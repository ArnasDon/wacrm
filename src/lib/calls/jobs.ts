import { supabaseAdmin } from '@/lib/supabase/admin'
import { sendAccountPush } from '@/lib/push/deliver'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { processCallTranscripts } from './transcription'

/** Returns false while the priority window is open or once the call is settled. */
export async function escalateCall(accountId: string, callId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin().rpc('escalate_whatsapp_call', { p_account: accountId, p_session: callId })
  if (error) throw error
  if (data?.length) await sendAccountPush({ accountId, userIds: data, kind: 'call', callId })
  return data !== null
}

/**
 * Open the call to the rest of the team when the assigned agent's window
 * ends. The scheduler runs once a minute, too late for a ringing phone, so the
 * server process that received the call keeps the clock. The database decides
 * whether the window is really over, which makes a second attempt harmless and
 * covers a small difference between both clocks. If this process restarts, the
 * next scheduler run takes over.
 */
export function scheduleEscalation(accountId: string, callId: string, delayMs: number) {
  const attempt = async (retry: boolean) => {
    const done = await escalateCall(accountId, callId).catch(() => false)
    if (!done && retry) setTimeout(() => void attempt(false), 2000)
  }
  setTimeout(() => void attempt(true), delayMs + 250)
}

export async function followUpMissedCall(accountId: string, callId: string) {
  const db = supabaseAdmin()
  // The task was inserted in the terminal transaction. Preserve it regardless
  // of the eligibility or outcome of the WhatsApp message.
  const { data: task, error } = await db.from('contact_tasks').select('id, conversation_id, contact_id')
    .eq('account_id', accountId).eq('call_session_id', callId).maybeSingle()
  if (error) throw error
  if (!task?.conversation_id) return
  const now = new Date()
  const { data: session, error: claimError } = await db.from('call_sessions').update({ followup_started_at: now.toISOString() })
    .eq('account_id', accountId).eq('id', callId).eq('outcome', 'missed').eq('direction', 'USER_INITIATED')
    .is('followup_started_at', null)
    // Incoming calls open a service window. Use the first event rather than
    // delivery time of a potentially delayed terminal retry.
    .gt('created_at', new Date(+now - 23 * 3600_000 - 55 * 60_000).toISOString())
    .select('wa_call_id, phone_number_id, created_at').maybeSingle()
  if (claimError) throw claimError
  if (!session) return

  const [line, settings] = await Promise.all([
    db.from('whatsapp_config').select('user_id').eq('account_id', accountId)
      .eq('phone_number_id', session.phone_number_id).maybeSingle(),
    db.from('call_workspace_settings').select('distribution_enabled').eq('account_id', accountId)
      .eq('phone_number_id', session.phone_number_id).maybeSingle(),
  ])
  if (line.error || settings.error) throw line.error || settings.error
  if (!line.data || !settings.data?.distribution_enabled) return
  await dispatchInboundToAiReply({ accountId, conversationId: task.conversation_id,
    contactId: task.contact_id, configOwnerUserId: line.data.user_id,
    // Dated at the call, so a message written just after it is never treated as
    // older than this notice and left without a reply.
    source: { kind: 'missed_call', id: session.wa_call_id, activityAt: session.created_at } })
}

export async function drainCallJobs() {
  const db = supabaseAdmin()
  const now = new Date()
  const quiet = new Date(+now - 5 * 60_000).toISOString()
  const [priority, expired, missed, lost] = await Promise.all([
    db.from('call_sessions').select('id, account_id')
      .eq('status', 'ringing').lte('priority_until', now.toISOString()).gt('expires_at', now.toISOString())
      .is('escalated_at', null).order('priority_until').limit(30),
    db.from('call_sessions').select('account_id, phone_number_id, wa_call_id, conversation_id, contact_id, expires_at')
      .eq('direction', 'USER_INITIATED').eq('status', 'ringing')
      .lt('expires_at', new Date(+now - 20_000).toISOString()).not('phone_number_id', 'is', null)
      .order('expires_at', { ascending: false }).gte('expires_at', new Date(+now - 24 * 3600_000).toISOString()).limit(30),
    db.from('contact_tasks').select('account_id, call_session_id, call_sessions!inner(followup_started_at, created_at)')
      .is('call_sessions.followup_started_at', null)
      .gt('call_sessions.created_at', new Date(+now - 23 * 3600_000 - 55 * 60_000).toISOString()).limit(30),
    // Answered calls whose end never arrived: no heartbeat for five minutes.
    db.from('call_sessions').select('id, account_id, phone_number_id, wa_call_id, conversation_id, contact_id, direction, connected_at, last_seen_at, created_at, ended_at')
      .is('outcome', null).in('status', ['claimed', 'connected', 'failed', 'ended', 'rejected'])
      .not('phone_number_id', 'is', null).not('wa_call_id', 'like', 'pending:%')
      .lt('created_at', quiet).gte('created_at', new Date(+now - 24 * 3600_000).toISOString())
      .or(`last_seen_at.is.null,last_seen_at.lt.${quiet}`).order('created_at').limit(30),
  ])
  const failure = priority.error || expired.error || missed.error || lost.error
  if (failure) throw failure
  await Promise.allSettled([
    ...priority.data.map((row) => escalateCall(row.account_id, row.id)),
    ...expired.data.map(async (row) => {
      const { data, error } = await db.rpc('finish_whatsapp_call', {
        p_account: row.account_id, p_line: row.phone_number_id, p_call: row.wa_call_id,
        p_conversation: row.conversation_id, p_contact: row.contact_id,
        p_duration: 0, p_at: row.expires_at, p_signal: 'timeout',
      })
      if (error) throw error
      if (data) await followUpMissedCall(row.account_id, data)
    }),
    ...lost.data.map(async (row) => {
      const end = row.ended_at ?? row.last_seen_at ?? row.connected_at ?? row.created_at
      const duration = row.connected_at ? Math.max(0, Math.round((+new Date(end) - +new Date(row.connected_at)) / 1000)) : 0
      const { data, error } = await db.rpc('finish_whatsapp_call', {
        p_account: row.account_id, p_line: row.phone_number_id, p_call: row.wa_call_id,
        p_conversation: row.conversation_id, p_contact: row.contact_id,
        p_duration: duration, p_at: end, p_signal: 'lost', p_direction: row.direction,
      })
      if (error) throw error
      if (data && row.direction === 'USER_INITIATED') await followUpMissedCall(row.account_id, data)
    }),
    ...missed.data.map((row) => followUpMissedCall(row.account_id, row.call_session_id)),
    processCallTranscripts(now),
  ]).then((results) => {
    if (results.some((result) => result.status === 'rejected')) throw new Error('One or more call jobs failed')
  })
}
