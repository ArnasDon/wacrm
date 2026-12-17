import { log } from '@/lib/observability/log'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { derivePresence, type StoredPresence } from '@/lib/presence'
import { hasMinRole, type AccountRole } from '@/lib/auth/roles'
import { sendAccountPush } from '@/lib/push/deliver'
import { followUpMissedCall, scheduleEscalation } from '@/lib/calls/jobs'
import { terminateCall } from '@/lib/whatsapp/calls-api'
import { isUuid } from '@/lib/calls/account'
import { queueCallTranscript } from '@/lib/calls/transcription'

// Meta ends an unanswered call after 30 to 60 seconds and says so with a
// terminate event, which withdraws the offer before this upper bound.
const RING_MS = 60_000
const NO_SESSION = '00000000-0000-0000-0000-000000000000'

export function isCallsWebhookField(field: string): boolean {
  return field === 'calls'
}

export interface WhatsAppCall {
  id?: string
  from?: string
  /** WhatsApp's id for the caller, also when they hide their number. */
  from_user_id?: string
  to?: string
  direction?: 'USER_INITIATED' | 'BUSINESS_INITIATED'
  session_id?: string
  event?: string
  timestamp?: string
  end_time?: string
  reason?: string
  status?: string
  duration?: number | string
  session?: { sdp_type?: string; sdp?: string }
  connection?: { webrtc?: { sdp?: string } }
  sdp?: string
  biz_opaque_callback_data?: string
  call_transcript?: { document?: { id?: string; sha256?: string; mime_type?: string } }
}

/** Outbound progress. Meta sends it next to `calls`, not as a message receipt. */
export interface WhatsAppCallStatus {
  id?: string
  timestamp?: string
  type?: string
  status?: string
  biz_opaque_callback_data?: string
}

export interface WhatsAppCallsWebhookChange {
  field: 'calls'
  value: {
    messaging_product: 'whatsapp'
    metadata: { display_phone_number?: string; phone_number_id: string }
    contacts?: Array<{ profile?: { name?: string }; wa_id?: string; user_id?: string }>
    calls?: WhatsAppCall[]
    statuses?: WhatsAppCallStatus[]
  }
}

function metaTime(value: string | undefined, fallback: number): number {
  const seconds = Number(value)
  return Number.isFinite(seconds) && seconds > 0 && seconds * 1000 <= fallback + 5000
    ? seconds * 1000 : fallback
}

// Media can be negotiated while the customer's phone is still ringing, so only
// this event says that a person picked up.
async function processCallStatus(accountId: string, line: string, status: WhatsAppCallStatus) {
  const signal = status.status?.toUpperCase()
  if (!status.id || (signal !== 'ACCEPTED' && signal !== 'REJECTED')) return
  const db = supabaseAdmin()
  const at = new Date(metaTime(status.timestamp, Date.now())).toISOString()
  const changes = signal === 'ACCEPTED'
    ? { status: 'connected', connected_at: at, answered_at: at, wa_call_id: status.id }
    : { end_reason: 'rejected', wa_call_id: status.id }
  // The status can overtake both the API response and the connect event.
  const keys = [status.id, ...(isUuid(status.biz_opaque_callback_data) ? [`pending:${status.biz_opaque_callback_data}`] : [])]
  const { error } = await db.from('call_sessions').update(changes)
    .eq('account_id', accountId).eq('phone_number_id', line).eq('direction', 'BUSINESS_INITIATED')
    .eq('status', 'claimed').is('outcome', null).in('wa_call_id', keys)
  if (error) throw error
}

async function processCall(accountId: string, line: string, call: WhatsAppCall, change: WhatsAppCallsWebhookChange) {
  const waCallId = call.id || call.session_id
  if (!waCallId) return
  const event = call.event?.toLowerCase()
  const offer = event === 'connect' || event === 'offer'
  const terminal = event === 'terminate' || event === 'end' || event === 'rejected'
  if (event === 'call_transcription_available') {
    await queueCallTranscript(accountId, line, waCallId, call.call_transcript?.document)
    return
  }
  if (!offer && !terminal) return

  const db = supabaseAdmin()
  const lookup = await db.from('call_sessions')
    .select('id, conversation_id, contact_id, outcome, direction')
    .eq('account_id', accountId).eq('phone_number_id', line).eq('wa_call_id', waCallId)
    .maybeSingle()
  if (lookup.error) throw lookup.error
  let existing = lookup.data
  const direction = call.direction ?? existing?.direction ?? 'USER_INITIATED'
  if (direction === 'BUSINESS_INITIATED' && (!existing || offer)) {
    const { data: outgoing, error } = await db.from('call_sessions')
      .select('id, conversation_id, contact_id, outcome, direction, wa_call_id, status')
      .eq('id', existing?.id ?? (isUuid(call.biz_opaque_callback_data) ? call.biz_opaque_callback_data : NO_SESSION))
      .eq('account_id', accountId).eq('phone_number_id', line).eq('direction', direction).maybeSingle()
    if (error) throw error
    if (!outgoing || (outgoing.wa_call_id !== waCallId && outgoing.wa_call_id !== `pending:${outgoing.id}`)) return
    const answer = call.connection?.webrtc?.sdp ?? call.session?.sdp
    const changes = { wa_call_id: waCallId,
      ...(offer && answer?.startsWith('v=0') && answer.length <= 65_536 ? { outgoing_sdp_answer: answer } : {}) }
    const { error: writeError } = await db.from('call_sessions').update(changes)
      .eq('id', outgoing.id).eq('account_id', accountId).eq('phone_number_id', line)
      .eq('wa_call_id', outgoing.wa_call_id).is('outcome', null)
    if (writeError) throw writeError
    if (offer) {
      // The agent hung up, or the API request timed out, while Meta was still
      // starting the call. Do not leave the customer's phone ringing.
      if (!['claimed', 'connected'].includes(outgoing.status)) {
        await terminateCall({ accountId, phoneNumberId: line, waCallId })
      }
      return
    }
    existing = outgoing
  }
  if (existing && (offer || existing.outcome)) return
  if (direction === 'BUSINESS_INITIATED' && !existing) return

  const now = Date.now()
  const createdAt = metaTime(call.timestamp, now)
  const expiresAt = createdAt + RING_MS
  const sdp = call.connection?.webrtc?.sdp ?? call.session?.sdp ?? call.sdp
  if (offer && (!sdp?.startsWith('v=0') || sdp.length > 65536 || expiresAt <= now)) return

  const contacts = change.value.contacts ?? []
  // A call that names nobody is from the only contact of its delivery.
  const named = Boolean(call.from || call.from_user_id)
  const caller = contacts.find((contact) => named
    ? (call.from && contact.wa_id === call.from) || (call.from_user_id && contact.user_id === call.from_user_id)
    : change.value.calls?.length === 1)
  const from = call.from ?? caller?.wa_id ?? call.from_user_id ?? caller?.user_id
  const resolved = existing ?? (from ? await resolveConversationByPhone(db, accountId, from, caller?.profile?.name) : null)
  const conversationId = resolved && ('conversationId' in resolved ? resolved.conversationId : resolved.conversation_id)
  const contactId = resolved && ('contactId' in resolved ? resolved.contactId : resolved.contact_id)

  if (terminal) {
    const parsed = Number(call.duration)
    const duration = Number.isFinite(parsed) ? Math.min(86400, Math.max(0, Math.floor(parsed))) : 0
    const status = (call.reason || call.status || event || '').toLowerCase()
    const { data, error } = await db.rpc('finish_whatsapp_call', {
      p_account: accountId, p_line: line, p_call: waCallId, p_conversation: conversationId,
      p_contact: contactId, p_duration: duration,
      p_at: new Date(metaTime(call.end_time, createdAt)).toISOString(), p_signal: status, p_direction: direction,
    })
    if (error) throw error
    if (data && direction === 'USER_INITIATED') await followUpMissedCall(accountId, data)
    return
  }

  if (!conversationId || !contactId) return
  const [conversation, settings] = await Promise.all([
    db.from('conversations').select('assigned_agent_id').eq('id', conversationId).eq('account_id', accountId).single(),
    db.from('call_workspace_settings').select('distribution_enabled, priority_seconds')
      .eq('account_id', accountId).eq('phone_number_id', line).maybeSingle(),
  ])
  if (conversation.error || settings.error) throw conversation.error || settings.error
  const enhanced = settings.data?.distribution_enabled === true
  const recipients = enhanced
    ? await db.rpc('call_available_agents', { p_account: accountId, p_at: new Date(now).toISOString() })
        .then(({ data, error }) => { if (error) throw error; return data as string[] })
    : await presentOperators(accountId, now)
  const assigned = conversation.data.assigned_agent_id as string | null
  const soleRecipient = assigned && recipients.includes(assigned) &&
    (!enhanced || settings.data!.priority_seconds > 0)
  const ringUserIds = soleRecipient ? [assigned] : recipients
  const priority = enhanced && soleRecipient ? new Date(now + settings.data!.priority_seconds * 1000).toISOString() : null
  const { data, error } = await db.from('call_sessions').upsert({
    account_id: accountId, phone_number_id: line,
    conversation_id: conversationId, contact_id: contactId,
    wa_call_id: waCallId, offer_sdp: sdp, ring_user_ids: ringUserIds, assigned_at_ring: assigned,
    priority_until: priority, created_at: new Date(createdAt).toISOString(),
    expires_at: new Date(expiresAt).toISOString(),
  }, { onConflict: 'wa_call_id', ignoreDuplicates: true }).select('id').maybeSingle()
  if (error) throw error
  if (!enhanced || !data) return
  if (priority) scheduleEscalation(accountId, data.id, settings.data!.priority_seconds * 1000)
  await sendAccountPush({ accountId, userIds: ringUserIds, kind: 'call', callId: data.id })
}

async function presentOperators(accountId: string, now: number) {
  const db = supabaseAdmin()
  const [members, presence] = await Promise.all([
    db.from('profiles').select('user_id, account_role').eq('account_id', accountId),
    db.from('member_presence').select('user_id, status, last_seen_at').eq('account_id', accountId),
  ])
  if (members.error || presence.error) throw members.error || presence.error
  const present = new Set(presence.data.filter((row) =>
    derivePresence(row.status as StoredPresence, row.last_seen_at, now) !== 'offline'
  ).map((row) => row.user_id))
  const candidates = members.data.filter((member) =>
    hasMinRole(member.account_role as AccountRole, 'agent') && present.has(member.user_id)
  )
  const permissions = await Promise.all(candidates.map(async (member) => {
    const { data, error } = await db.rpc('account_user_has_permission', {
      target_account_id: accountId, target_user_id: member.user_id, target_permission: 'calls.control',
    })
    if (error) throw error
    return data ? member.user_id as string : null
  }))
  return permissions.filter((id): id is string => id !== null)
}

/**
 * Returns false if any event failed. Repeating them is safe: what was already
 * recorded stays as it is.
 */
export async function handleCallsWebhookChange(accountId: string, change: WhatsAppCallsWebhookChange): Promise<boolean> {
  const line = change.value.metadata.phone_number_id
  const events = [
    ...(change.value.statuses ?? []).map((status) => () => processCallStatus(accountId, line, status)),
    ...(change.value.calls ?? []).map((call) => () => processCall(accountId, line, call, change)),
  ]
  let handled = true
  for (const run of events) {
    try {
      await run()
    } catch (error) {
      log.error('call.event_failed', { accountId, error })
      handled = false
    }
  }
  return handled
}
