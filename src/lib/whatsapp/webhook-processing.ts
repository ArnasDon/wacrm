import { createHash } from 'node:crypto'
import { sendAccountPush } from '@/lib/push/deliver'
import { isCommercialIntake } from '@/lib/ai/commercial-intake'
import { normalizePhone, phonesMatch } from '@/lib/whatsapp/phone-utils'
import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe'
import { runAutomationsForTrigger } from '@/lib/automations/engine'
import { dispatchInboundToFlows } from '@/lib/flows/engine'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import {
  recordReferralTouch,
  type WhatsAppReferral,
} from '@/lib/attribution/capture'
import { captureTrackedLinkTouch } from '@/lib/attribution/tracked-links'
import {
  handleTemplateWebhookChange,
  isTemplateWebhookField,
} from '@/lib/whatsapp/template-webhook'
import {
  handleCallsWebhookChange,
  isCallsWebhookField,
  type WhatsAppCall,
  type WhatsAppCallsWebhookChange,
} from '@/lib/whatsapp/call-webhook'
import { handleOptOutKeyword } from '@/lib/whatsapp/broadcast-core-opt-out'
import { findOrCreateConversation } from '@/lib/whatsapp/resolve-conversation'
import { log, withLogContext } from '@/lib/observability/log'
import { supabaseAdmin } from '@/lib/supabase/admin'
import type { JobContext } from '@/lib/jobs/types'

/**
 * Shared inbound-webhook pipeline. Extracted out of the route handlers
 * so both `/api/whatsapp/webhook` (the legacy, single deployment-wide
 * app secret route) and `/api/whatsapp/webhook/[token]` (the
 * per-account route, for a client running their own Meta app) drive
 * the exact same processing — a fix like the phone_normalized dedup
 * bug only has to land once.
 */

export interface WhatsAppMessage {
  id: string
  /**
   * The sender's number. Documented as always present — and in the
   * incident that motivated `matchContactForMessage` it was not, while
   * `contacts[].wa_id` carried the same number. Optional so the
   * compiler keeps that path handled rather than trusting the doc.
   */
  from?: string
  /**
   * Meta's business-scoped id for the sender. It is the only identity in
   * the payload when the customer uses a WhatsApp username and Meta
   * withholds the number.
   */
  from_user_id?: string
  timestamp: string
  type: string
  unsupported?: { type?: string }
  errors?: { code?: number }[]
  text?: { body: string }
  image?: { id: string; mime_type: string; caption?: string }
  video?: { id: string; mime_type: string; caption?: string }
  document?: { id: string; mime_type: string; filename?: string; caption?: string }
  audio?: { id: string; mime_type: string }
  sticker?: { id: string; mime_type: string }
  location?: { latitude: number; longitude: number; name?: string; address?: string }
  reaction?: { message_id: string; emoji: string }
  /**
   * Set when the customer taps a button or list row on an interactive
   * message we sent. `button_reply.id` / `list_reply.id` is whatever id
   * we put on the button/row when sending — the Flows engine uses this
   * to advance the per-contact run.
   */
  interactive?: {
    type: 'button_reply' | 'list_reply' | 'call_permission_reply'
    call_permission_reply?: { response?: string; is_permanent?: boolean }
    button_reply?: { id: string; title: string }
    list_reply?: { id: string; title: string; description?: string }
  }
  /**
   * Set when the customer taps a QUICK_REPLY button on a *template*. Meta
   * uses this envelope instead of `interactive`: the label in `text` and
   * the value configured on the template in `payload`.
   */
  button?: { text?: string; payload?: string }
  /** Present when the customer swipe-replies to one of our messages. */
  context?: { id: string }
  /**
   * Present only on the FIRST message after a customer taps a
   * Click-to-WhatsApp ad (or a click-to-WhatsApp post). `source_id` is
   * the ad id — the only link that exists between a phone number and
   * the campaign that paid for it. Captured by `recordReferralTouch`
   * below; see src/lib/attribution/capture.ts.
   */
  referral?: WhatsAppReferral
}

/**
 * One sender's identity, as Meta sends it alongside inbound messages.
 * `wa_id` is that sender's own number — the join key back to
 * `message.from` (see `matchContactForMessage`).
 */
export interface WhatsAppContact {
  profile?: { name?: string; username?: string }
  wa_id?: string
  /** Same id as `message.from_user_id`. */
  user_id?: string
}

export interface WhatsAppMessageStatus {
  id: string
  status: string
  timestamp: string
  recipient_id: string
  /** Why Meta could not deliver it. Only on `failed`. */
  errors?: Array<{
    code?: number
    title?: string
    message?: string
    error_data?: { details?: string }
  }>
}

export interface WhatsAppWebhookEntry {
  /** The WhatsApp Business Account (WABA) the event belongs to. */
  id: string
  changes: WhatsAppChange[]
}

export interface WhatsAppChange {
  value: {
    messaging_product: string
    metadata: {
      display_phone_number: string
      phone_number_id: string
    }
    contacts?: WhatsAppContact[]
    messages?: WhatsAppMessage[]
    calls?: WhatsAppCall[]
    statuses?: WhatsAppMessageStatus[]
  }
  field: string
}

export interface ProcessWebhookOptions {
  /**
   * Called once per messaging/status change entry with its
   * `value.metadata.phone_number_id`, BEFORE that entry is processed.
   * Returning `false` drops the entry (logged, not thrown).
   *
   * This is how the per-account route stops one Meta app from being
   * able to inject messages that claim to belong to a WhatsApp number
   * connected under a DIFFERENT wacrm account/app secret — Meta allows
   * several WABAs to share one app's webhook callback, so a single
   * delivery to an account's dedicated URL can legitimately (or, from
   * a hostile app, illegitimately) carry entries for numbers outside
   * that account. Template events carry no number, so they ask about the
   * number of each account connected to the entry's WABA.
   *
   * Omitted entirely by the legacy shared-secret route, where every
   * entry is implicitly authorized (there is only one app secret for
   * the whole deployment, so there is nothing to distinguish).
   */
  isEntryAuthorized?: (phoneNumberId: string) => Promise<boolean>
}

/**
 * Pair an inbound message with the `contacts` entry for ITS sender.
 *
 * Meta sends one `contacts` entry per unique *sender*, not one per
 * message, so the two arrays are not positionally aligned: a batch of
 * three messages from two people arrives as `messages.length === 3` and
 * `contacts.length === 2`. Pairing by index (`contacts[i] ||
 * contacts[0]`) therefore stamped the wrong person's name onto message
 * #3 — and because `findOrCreateContact` also *updates* the name when it
 * differs, every later message kept renaming an existing contact to
 * whoever happened to be first in the batch.
 *
 * `wa_id` is the sender's own number and has been in the payload all
 * along; match on that. `phonesMatch` covers the trunk-prefix variance
 * WhatsApp is inconsistent about (MX/AR numbers arrive with and without
 * the extra digit). The positional guess stays as the last resort so a
 * payload shaped differently than documented degrades to the old
 * behaviour rather than dropping the message.
 *
 * A message that only carries `from_user_id` pairs on that id and gets no
 * positional guess: the guess would lend it another customer's number and
 * file the message in their chat.
 */
export function matchContactForMessage(
  contacts: WhatsAppContact[] | undefined,
  message: Pick<WhatsAppMessage, 'from' | 'from_user_id'>,
  index: number,
): WhatsAppContact | undefined {
  const list = contacts ?? []
  const from = normalizePhone(message?.from ?? '')

  if (from) {
    const exact = list.find((c) => normalizePhone(c?.wa_id ?? '') === from)
    if (exact) return exact
    const variant = list.find((c) => c?.wa_id && phonesMatch(c.wa_id, from))
    if (variant) return variant
  } else if (message?.from_user_id) {
    return list.find((c) => c?.user_id === message.from_user_id)
  }

  return list[index] ?? list[0]
}

/** A change already matched to the account it belongs to, and allowed for it. */
export interface AccountChange {
  accountId: string
  /** The admin who connected the line: author of the rows that need one. */
  ownerUserId: string
  /** False when the call events of this line only count on its own URL. */
  callsAllowed: boolean
  change: WhatsAppChange
}

export interface MessageUnit {
  type: 'message'
  ownerUserId: string
  line: string
  callsAllowed: boolean
  message: WhatsAppMessage
  contact?: WhatsAppContact
}

/** The smallest piece of a delivery that can succeed or fail on its own. */
export type DeliveryUnit =
  | { type: 'template'; change: WhatsAppChange }
  | { type: 'status'; status: WhatsAppMessageStatus }
  | { type: 'call'; callId: string; change: WhatsAppCallsWebhookChange }
  | MessageUnit

/**
 * Resolves only once the automations it started have finished. The routes
 * await it inside `after()`, and on shutdown the server waits for that and
 * for nothing else. They run alongside the rest of the delivery, so a slow
 * one never holds back another customer's message.
 */
export async function processWebhook(
  body: { entry?: WhatsAppWebhookEntry[] },
  options: ProcessWebhookOptions = {},
) {
  await processChanges((await resolveDelivery(body, options)).changes)
}

/**
 * Who each change is for. A change whose account could not be looked up is
 * left out and its failure returned, so the caller can refuse the delivery.
 */
export async function resolveDelivery(
  body: { entry?: WhatsAppWebhookEntry[] },
  options: ProcessWebhookOptions = {},
): Promise<{ changes: AccountChange[]; error?: unknown }> {
  const changes: AccountChange[] = []
  let failure: unknown

  for (const entry of body.entry ?? []) {
    for (const change of entry.changes) {
      try {
        changes.push(...(await accountsForChange(entry.id, change, options)))
      } catch (error) {
        log.error('webhook.account_lookup_failed', { error, line: change.value?.metadata?.phone_number_id })
        failure ??= error
      }
    }
  }
  return { changes, error: failure }
}

async function accountsForChange(
  wabaId: string | undefined,
  change: WhatsAppChange,
  options: ProcessWebhookOptions,
): Promise<AccountChange[]> {
  // Template-lifecycle events (status / quality / components updates from
  // Meta) have a different value shape and carry no number.
  if (isTemplateWebhookField(change.field)) {
    const accounts = await accountsForWaba(wabaId, options)
    return accounts.map((account) => ({ ...account, callsAllowed: false, change }))
  }

  const phoneNumberId = change.value.metadata?.phone_number_id
  if (!phoneNumberId) return []

  if (options.isEntryAuthorized && !(await options.isEntryAuthorized(phoneNumberId))) {
    // Its number belongs to another app than the one that signed this.
    log.warn('webhook.entry_rejected', { line: phoneNumberId, code: 'other_app' })
    return []
  }

  const { data: configs, error } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('*')
    .eq('phone_number_id', phoneNumberId)
  if (error) throw error

  if (!configs || configs.length === 0) {
    log.error('webhook.entry_rejected', { line: phoneNumberId, code: 'unknown_line' })
    return []
  }
  if (configs.length > 1) {
    // Each number must map to a single account: resolve the duplicates.
    log.error('webhook.entry_rejected', {
      line: phoneNumberId,
      code: 'duplicate_line',
      accounts: configs.map((c: { account_id: string }) => c.account_id).join(','),
    })
    return []
  }
  const [config] = configs
  return [
    {
      accountId: config.account_id,
      ownerUserId: config.user_id,
      callsAllowed: !config.meta_app_secret_encrypted || Boolean(options.isEntryAuthorized),
      change,
    },
  ]
}

/** In the order they have to be handled. */
export function unitsOf({ ownerUserId, callsAllowed, change }: AccountChange): DeliveryUnit[] {
  if (isTemplateWebhookField(change.field)) return [{ type: 'template', change }]

  const { value } = change
  const units: DeliveryUnit[] = []
  // Call progress also uses `statuses`.
  if (!isCallsWebhookField(change.field)) {
    for (const status of value.statuses ?? []) units.push({ type: 'status', status })
  } else if (callsAllowed) {
    const calls = change as WhatsAppCallsWebhookChange
    const { statuses = [], calls: events = [], contacts } = calls.value
    for (const status of statuses) {
      units.push({
        type: 'call',
        callId: status.id ?? '',
        change: { ...calls, value: { ...calls.value, calls: [], statuses: [status] } },
      })
    }
    for (const call of events) {
      units.push({
        type: 'call',
        callId: call.id ?? call.session_id ?? '',
        change: {
          ...calls,
          value: {
            ...calls.value,
            // Alone, a call without a number takes the only contact as its
            // caller. That guess is not valid for one of several.
            contacts: events.length > 1 && !call.from ? [] : contacts,
            calls: [call],
            statuses: [],
          },
        },
      })
    }
  }
  value.messages?.forEach((message, index) => {
    units.push({
      type: 'message',
      ownerUserId,
      callsAllowed,
      line: value.metadata.phone_number_id,
      message,
      contact: matchContactForMessage(value.contacts, message, index),
    })
  })
  return units
}

/**
 * Handles everything here and now, one after another. Returns false when
 * something could not be saved; repeating the same changes is safe and only
 * adds what is missing.
 *
 * Meta batches several customers' messages in one delivery, so each unit has
 * its own try/catch: a malformed payload must not take the others with it.
 */
export async function processChanges(changes: AccountChange[]): Promise<boolean> {
  const automations: Promise<void>[] = []
  let saved = true
  try {
    for (const item of changes) {
      for (const unit of unitsOf(item)) {
        await withLogContext({ accountId: item.accountId, wamid: wamidOf(unit) }, async () => {
          try {
            if (unit.type === 'message') {
              const turn = await storeMessage(item.accountId, unit)
              if (turn) await attendMessage(item.accountId, turn, automations)
            } else {
              await processUnit(item.accountId, unit)
            }
          } catch (error) {
            log.error(`${unit.type}.failed`, { error })
            saved = false
          }
        })
      }
    }
  } finally {
    await Promise.all(automations)
  }
  return saved
}

export function wamidOf(unit: DeliveryUnit): string | undefined {
  if (unit.type === 'message') return unit.message?.id
  return unit.type === 'status' ? unit.status.id : undefined
}

/** Everything but a message. Safe to repeat. Throws if it was not saved. */
export async function processUnit(
  accountId: string,
  unit: Exclude<DeliveryUnit, MessageUnit>,
  job?: JobContext,
): Promise<void> {
  switch (unit.type) {
    case 'template':
      await handleTemplateWebhookChange(
        { field: unit.change.field, value: unit.change.value as unknown },
        supabaseAdmin(),
        [accountId],
      )
      return
    case 'status':
      return handleStatusUpdate(accountId, unit.status, job)
    case 'call':
      if (!(await handleCallsWebhookChange(accountId, unit.change))) throw new Error('Call event not processed')
  }
}

/**
 * Accounts a template event may touch: those connected to the WABA it comes
 * from, through an app that signed this delivery. An account without a
 * `waba_id` gets none. It cannot submit or sync templates either, and once
 * the id is saved, "Sync from Meta" brings their status up to date.
 */
async function accountsForWaba(
  wabaId: string | undefined,
  options: ProcessWebhookOptions,
): Promise<Array<{ accountId: string; ownerUserId: string }>> {
  if (!wabaId) return []
  const { data, error } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('account_id, user_id, phone_number_id')
    .eq('waba_id', wabaId)
  if (error) throw error

  const accounts: Array<{ accountId: string; ownerUserId: string }> = []
  for (const config of data) {
    if (
      !options.isEntryAuthorized ||
      (await options.isEntryAuthorized(config.phone_number_id))
    ) {
      accounts.push({ accountId: config.account_id, ownerUserId: config.user_id })
    }
  }
  if (accounts.length === 0) log.warn('webhook.entry_rejected', { code: 'unknown_waba', waba: wabaId })
  return accounts
}

/**
 * Record a delivery status on the account's message or broadcast recipient.
 * The database decides (migration 075): a status only moves forward, and one
 * that arrives before its message is kept until the message is stored.
 */
async function handleStatusUpdate(accountId: string, status: WhatsAppMessageStatus, job?: JobContext) {
  const failure = status.status === 'failed' ? status.errors?.[0] : undefined
  const seconds = Number(status.timestamp)
  const { data: conversationIds, error } = await supabaseAdmin().rpc('apply_message_status', {
    p_account: accountId,
    p_wamid: status.id,
    p_status: status.status,
    p_at: new Date(seconds > 0 ? seconds * 1000 : Date.now()).toISOString(),
    p_error_code: Number.isInteger(failure?.code) ? failure?.code : null,
    p_error_title: failure?.title ?? failure?.message ?? null,
    p_error_details: failure?.error_data?.details ?? null,
  })
  if (error) throw error
  log.event('message.status', { code: status.status, error_code: failure?.code })

  // Webhook fan-out for messages we store (inbox / API sends), and only when
  // the message is now in this status: a late one is not news.
  for (const conversationId of (conversationIds ?? []) as string[]) {
    await dispatchWebhookEvent(supabaseAdmin(), accountId, 'message.status_updated', {
      whatsapp_message_id: status.id,
      conversation_id: conversationId,
      status: status.status,
    }, job && { key: `${status.id}:${status.status}` })
  }
}

/**
 * If an inbound message's sender is on a still-unreplied
 * broadcast_recipients row, flip it to `replied` so the reply count
 * advances on the parent broadcast.
 *
 * Runs on a best-effort basis — failures here must not break the
 * main inbound-message flow, so errors are swallowed with a log.
 */
async function flagBroadcastReplyIfAny(accountId: string, contactId: string) {
  try {
    // Most recent outbound broadcast in this account that hasn't
    // been replied to yet. Account-scoped so a shared inbox reply
    // marks the broadcast as replied regardless of which teammate
    // sent it.
    const { data: recs, error } = await supabaseAdmin()
      .from('broadcast_recipients')
      .select('id, status, broadcast_id, broadcasts!inner(account_id)')
      .eq('contact_id', contactId)
      .eq('broadcasts.account_id', accountId)
      .in('status', ['sent', 'delivered', 'read'])
      .order('created_at', { ascending: false })
      .limit(1)

    if (error) throw error
    if (recs.length === 0) return

    const row = recs[0]
    const { error: updErr } = await supabaseAdmin()
      .from('broadcast_recipients')
      .update({ status: 'replied', replied_at: new Date().toISOString() })
      .eq('id', row.id)

    if (updErr) {
      log.error('broadcast.reply_not_marked', { error: updErr })
    }
  } catch (err) {
    log.error('broadcast.reply_not_marked', { error: err })
  }
}

/**
 * Resolve a Meta-side message_id into the matching internal UUID, scoped
 * to one conversation. Returns null when we never received the parent
 * (e.g. a swipe-reply to a message older than this CRM install).
 */
async function lookupInternalIdByMetaId(
  metaId: string,
  conversationId: string
): Promise<string | null> {
  const { data, error } = await supabaseAdmin()
    .from('messages')
    .select('id')
    .eq('message_id', metaId)
    .eq('conversation_id', conversationId)
    .maybeSingle()
  if (error) throw error
  return data?.id ?? null
}

/**
 * Persist an inbound reaction. WhatsApp reactions are not new messages —
 * they're per-(target, actor) state. We upsert / delete on
 * `message_reactions`, never write a row into `messages`.
 *
 * A missing parent (we never received it) is logged and skipped.
 */
async function handleReaction(
  message: WhatsAppMessage,
  conversationId: string,
  contactId: string
) {
  const reaction = message.reaction
  if (!reaction?.message_id) return

  const targetInternalId = await lookupInternalIdByMetaId(
    reaction.message_id,
    conversationId
  )
  if (!targetInternalId) {
    log.warn('reaction.skipped', { code: 'target_not_found' })
    return
  }

  // Empty emoji = removal (per Meta's Cloud API spec).
  if (!reaction.emoji) {
    const { error: delError } = await supabaseAdmin()
      .from('message_reactions')
      .delete()
      .eq('message_id', targetInternalId)
      .eq('actor_type', 'customer')
      .eq('actor_id', contactId)
    if (delError) throw delError
    return
  }

  const { error: upsertError } = await supabaseAdmin()
    .from('message_reactions')
    .upsert(
      {
        message_id: targetInternalId,
        conversation_id: conversationId,
        actor_type: 'customer',
        actor_id: contactId,
        emoji: reaction.emoji,
      },
      { onConflict: 'message_id,actor_type,actor_id' }
    )
  if (upsertError) throw upsertError
}

/** A stored message and what the engines need to answer it. */
export interface InboundTurn {
  ownerUserId: string
  conversationId: string
  contactId: string
  assignedAgentId: string | null
  /** False when Meta withheld the number: there is nowhere to send an answer. */
  canReply: boolean
  contactCreated: boolean
  isFirstInboundMessage: boolean
  message: WhatsAppMessage
}

/** Kind of the job that attends a stored message. */
export const TURN_JOB = 'whatsapp.turn'

/**
 * Puts the message in its chat. Returns what is left to do, or null when
 * there is nothing: a reaction, a permission reply, a repeated delivery.
 *
 * With `job`, the pending work is written down in the same transaction as the
 * message and null is returned. Throws if the message was not saved.
 */
export async function storeMessage(
  accountId: string,
  unit: MessageUnit,
  job?: JobContext,
): Promise<InboundTurn | null> {
  const { message, contact, ownerUserId } = unit
  if (message.interactive?.type === 'call_permission_reply') {
    await recordCallPermission(accountId, unit)
    return null
  }

  // WhatsApp sends the photos and videos of an album as separate messages.
  // Its notice is not a message: nothing is stored and nobody answers it. Only
  // a referral in it is kept, below.
  const isUnsupported = message.type === 'unsupported' || message.type === 'unknown'
  const subtype = message.unsupported?.type
  const isAlbumNotice = isUnsupported && subtype === 'album'
  if (isUnsupported) {
    const errorCode = Array.isArray(message.errors)
      ? message.errors.find((error) => Number.isSafeInteger(error?.code))?.code
      : undefined
    log.event('message.unsupported', {
      accountId,
      wamid: message.id,
      subtype: typeof subtype === 'string' && /^[a-z][a-z0-9_]{0,47}$/.test(subtype) ? subtype : null,
      code: errorCode ?? null,
    })
    if (isAlbumNotice && !message.referral) return null
  }

  const sender = resolveSender(accountId, message, contact)
  if (!sender.phone && !sender.userId) {
    // Nothing says who wrote. The message is kept in a chat of its own;
    // a reaction has no text to keep and no chat to belong to.
    log.error('message.unknown_sender', { code: message.type, fields: Object.keys(message).join(',') })
    if (message.type === 'reaction') return null
  }
  // What an attempt that was cut short created is still new.
  const isNew = (row: { created_at?: string | null }, created: boolean) =>
    created || (!!job && job.attempt > 1 && Date.parse(row.created_at ?? '') >= Date.parse(job.createdAt))

  const contactOutcome = await findOrCreateContact(accountId, ownerUserId, sender)
  const contactRecord = contactOutcome.contact

  const { conversation, created: conversationCreated } = await findOrCreateConversation(supabaseAdmin(), {
    accountId,
    contactId: contactRecord.id,
    userId: ownerUserId,
  })

  // Record where this lead came from, if the message says. Runs before
  // the reaction short-circuit so no referral is ever missed, and costs
  // nothing on ordinary messages: with no `referral` the helper returns
  // without a single query. Never throws — attribution is reporting
  // metadata and must not cost the customer their message.
  await recordReferralTouch({
    db: supabaseAdmin(),
    accountId,
    contactId: contactRecord.id,
    conversationId: conversation.id,
    wamid: message.id,
    referral: message.referral,
    occurredAt: new Date(Number(message.timestamp) * 1000),
  }).catch((error) => {
    log.error('attribution.failed', { error, code: 'referral' })
    return null
  })

  // Fallback for channels with no referral of their own (Google Ads, a
  // landing page, a flyer): look for a tracked-link tag in the message
  // text. Only when Meta gave us nothing — a real referral is ground
  // truth from the platform and always takes priority over a
  // customer-editable text tag.
  if (!message.referral) {
    await captureTrackedLinkTouch({
      db: supabaseAdmin(),
      accountId,
      contactId: contactRecord.id,
      conversationId: conversation.id,
      wamid: message.id,
      text: message.text?.body,
      occurredAt: new Date(Number(message.timestamp) * 1000),
    }).catch((error) => {
      log.error('attribution.failed', { error, code: 'tracked_link' })
      return null
    })
  }

  // Emit conversation.created as soon as the thread is opened — BEFORE
  // the reaction short-circuit below — so a conversation first opened by
  // a reaction still fires the event, and a subscriber always sees the
  // thread open before its first message.received.
  if (isNew(conversation, conversationCreated)) {
    await dispatchWebhookEvent(supabaseAdmin(), accountId, 'conversation.created', {
      conversation_id: conversation.id,
      contact_id: contactRecord.id,
    }, job && { key: conversation.id })
  }

  if (isAlbumNotice) return null

  // Reactions short-circuit here — they aren't messages. We never insert
  // into `messages`, never bump unread_count, never update last_message_text.
  // Done before parseMessageContent so the media-URL fetch is skipped.
  if (message.type === 'reaction') {
    await handleReaction(message, conversation.id, contactRecord.id)
    return null
  }

  // Resolve swipe-reply context if present. A missing parent is fine —
  // we just store NULL and the UI renders the message without a quote.
  let replyToInternalId: string | null = null
  if (message.context?.id) {
    replyToInternalId = await lookupInternalIdByMetaId(message.context.id, conversation.id).catch((error) => {
      // Here and now, the message matters more than its quote.
      if (job) throw error
      log.error('message.quote_lookup_failed', { error })
      return null
    })
    if (!replyToInternalId) log.warn('message.quote_not_found')
  }

  const turn: Omit<InboundTurn, 'isFirstInboundMessage'> = {
    ownerUserId,
    conversationId: conversation.id,
    contactId: contactRecord.id,
    assignedAgentId: conversation.assigned_agent_id ?? null,
    canReply: Boolean(normalizePhone(contactRecord.phone ?? '')),
    contactCreated: isNew(contactRecord, contactOutcome.wasCreated),
    message,
  }
  const stored = await recordInboundMessage(accountId, turn, replyToInternalId, Boolean(job))
  if (!stored) {
    log.warn('message.duplicate', { conversationId: conversation.id })
    return null
  }
  log.event('message.received', { conversationId: conversation.id, code: message.type })
  return job ? null : { ...turn, ...stored }
}

async function recordCallPermission(accountId: string, { message, contact, line, callsAllowed }: MessageUnit) {
  const reply = message.interactive?.call_permission_reply
  const recipient = (message.from ?? contact?.wa_id ?? '').replace(/\D/g, '')
  const seconds = Number(message.timestamp)
  if (!callsAllowed || !/^[1-9]\d{6,14}$/.test(recipient) ||
    !reply || (reply.response !== 'accept' && reply.response !== 'reject') ||
    !(Number.isFinite(seconds) && seconds > 0 && seconds * 1000 < Date.now() + 60000)) return
  const { error } = await supabaseAdmin().rpc('record_whatsapp_call_grant', {
    p_account: accountId, p_line: line, p_recipient: recipient,
    p_message: message.id, p_granted: reply.response === 'accept' && reply.is_permanent === true,
    p_at: new Date(seconds * 1000).toISOString(),
  })
  if (error) throw error
}

/**
 * Everything that follows a stored message: notices, flows, automations, the
 * AI and the account's own integrations.
 *
 * With `job` this may be a second attempt after one that was cut short. Each
 * step that can reach the customer then looks for its own trace first: what
 * had begun is not repeated, because a message sent twice is worse than one
 * the team has to send.
 */
export async function attendMessage(
  accountId: string,
  turn: InboundTurn,
  // Automations started here and awaited by the caller.
  automations: Promise<void>[],
  job?: JobContext,
) {
  const { message, ownerUserId, conversationId, contactId, canReply, isFirstInboundMessage } = turn
  const { contentText, mediaType, interactiveReplyId } = parseMessageContent(message)
  const repeated = (job?.attempt ?? 1) > 1

  // Before anything that answers. Queued, a failure tries again; here and now
  // it must not leave the customer without an answer.
  try {
    await handleOptOutKeyword({ accountId, contactId, text: contentText })
  } catch (error) {
    if (job) throw error
    log.error('opt_out.failed', { error })
  }

  const announce = () =>
    dispatchWebhookEvent(supabaseAdmin(), accountId, 'message.received', {
      conversation_id: conversationId,
      contact_id: contactId,
      whatsapp_message_id: message.id,
      content_type: storedContentType(message.type),
      text: contentText,
    }, job && { key: message.id })
  // Queued, it costs one write: the integration need not wait for the AI.
  if (job) await announce()

  if (!repeated) {
    await sendAccountPush({
      accountId,
      userIds: turn.assignedAgentId ? [turn.assignedAgentId] : undefined,
      kind: 'message',
      conversationId,
    })

    // If this contact was a recent broadcast recipient, flag the reply
    // so the broadcast's `replied_count` advances (via the aggregate
    // trigger installed in migration 003).
    await flagBroadcastReplyIfAny(accountId, contactId)
  }

  // ============================================================
  // Flow runner dispatch.
  //
  // If the runner consumes the message (it either advanced an active
  // run or started a new one), we suppress the `new_message_received`
  // + `keyword_match` automation triggers for this inbound. Customer
  // is navigating the bot menu, not sending a fresh trigger word
  // that should fork into automations.
  //
  // The relationship-level triggers (`new_contact_created`,
  // `first_inbound_message`) still fire even when consumed — those
  // are about WHO is messaging, not what they said.
  //
  // Awaited (not fire-and-forget) because we need the `consumed`
  // result before deciding whether to dispatch automations. The
  // runner has its own try/catch and never throws. Accounts with
  // no active flows take the runner's early-exit "no_match" path
  // basically for free (one indexed SELECT for the active run).
  //
  // Flows and the AI only exist to answer, and without a number there is
  // nowhere to send the answer: both are skipped and the chat waits for
  // the team. Automations still run — they can also tag or assign.
  // ============================================================
  const earlier = repeated ? await earlierFlowResult(accountId, contactId, message.id) : null
  const flowResult = earlier ?? (canReply
    ? await dispatchInboundToFlows({
        accountId,
        userId: ownerUserId,
        contactId,
        conversationId,
        message:
          interactiveReplyId
            ? {
                kind: 'interactive_reply',
                reply_id: interactiveReplyId,
                reply_title: contentText ?? '',
                meta_message_id: message.id,
              }
            : {
                kind: 'text',
                text: contentText ?? message.text?.body ?? '',
                meta_message_id: message.id,
              },
        isFirstInboundMessage,
      })
    : { consumed: false })
  const flowConsumed = flowResult.consumed

  // Fire any automations that react to this webhook event. All dispatches
  // run here (not earlier) so the contact, conversation, and inbound
  // message all exist before any step — including send_message — runs.
  // Not awaited here, so a slow one doesn't hold back the AI reply or the
  // next message; the caller waits for all of them before resolving.
  const inboundText = contentText ?? message.text?.body ?? ''
  const automationTriggers: (
    | 'new_contact_created'
    | 'first_inbound_message'
    | 'new_message_received'
    | 'keyword_match'
    | 'interactive_reply'
  )[] = []
  // Content-level triggers are suppressed when a flow consumed the
  // message — see the comment block above.
  if (!flowConsumed) {
    automationTriggers.push('new_message_received', 'keyword_match')
    // Interactive tap → fire the interactive_reply trigger too (only
    // meaningful when a button/list reply actually arrived). Enables
    // automation-only chained menus; when a Flow owns the menu it will
    // have consumed the reply and this is skipped.
    if (interactiveReplyId) {
      automationTriggers.push('interactive_reply')
    }
  }
  // new_contact_created fires only when the webhook just auto-created the
  // contact row. first_inbound_message fires whenever this is the contact's
  // first-ever customer-sent message — a superset that also catches
  // manually-imported contacts sending for the first time. We dispatch both
  // so users can pick whichever semantic they want; an automation that
  // listens to only one trigger runs only when that trigger matches.
  if (turn.contactCreated && (isFirstInboundMessage || !job)) automationTriggers.unshift('new_contact_created')
  if (isFirstInboundMessage) automationTriggers.unshift('first_inbound_message')
  // The WhatsApp intake cannot change the sales pipeline in an account
  // using AI quoting, including when a deterministic responder runs first.
  const commercialIntake = automationTriggers.length > 0 && await isCommercialIntake(accountId)
  for (const triggerType of automationTriggers) {
    automations.push(runAutomationsForTrigger({
      accountId,
      triggerType,
      contactId,
      // Each automation takes a message once, so another attempt is harmless.
      sourceId: message.id,
      context: {
        commercial_intake: commercialIntake,
        message_text: inboundText,
        conversation_id: conversationId,
        // Only set on interactive taps; drives the interactive_reply
        // trigger's exact-id match.
        interactive_reply_id: interactiveReplyId ?? undefined,
      },
    }).catch((error) => log.error('automation.failed', { error, conversationId })))
  }

  // AI auto-reply also handles captionless images and PDFs. The agent
  // checks the account's media settings before replying to those events.
  const isPdf = message.type === 'document' &&
    (mediaType?.split(';')[0].trim().toLowerCase() === 'application/pdf' ||
      /\.pdf$/i.test(message.document?.filename ?? ''))
  const inboundMedia = message.type === 'image'
    ? { type: 'image' as const, hasCaption: Boolean(inboundText.trim()) }
    : isPdf
      ? { type: 'document' as const, hasCaption: Boolean(message.document?.caption?.trim()) }
      : undefined
  if (canReply && !flowConsumed && !interactiveReplyId && (inboundText.trim() || inboundMedia)) {
    if (repeated) await reopenAiTurn(accountId, conversationId, message.id)
    await dispatchInboundToAiReply({
      accountId,
      conversationId,
      contactId,
      configOwnerUserId: ownerUserId,
      source: { kind: 'message', id: message.id, activityAt: new Date(Number(message.timestamp) * 1000).toISOString() },
      inboundMedia,
    })
  } else {
    // So that «why didn't the AI answer?» has a row for every message.
    const { error } = await supabaseAdmin().rpc('record_ai_reply_skip', {
      p_account: accountId,
      p_conversation: conversationId,
      p_kind: 'message',
      p_source: message.id,
      p_activity: new Date(Number(message.timestamp) * 1000).toISOString(),
      p_outcome: flowConsumed
        ? 'flow_answered'
        : !canReply
          ? 'cannot_reply'
          : interactiveReplyId
            ? 'button_reply'
            : 'unsupported_type',
    })
    if (error) log.error('ai.skip_not_recorded', { error, conversationId })
  }

  // message.received webhook (public API). Awaited — not fire-and-forget
  // — because we're inside the route's `after()` block, which only keeps
  // the function alive for promises it can see; a detached promise could
  // be frozen before it delivers. `dispatchWebhookEvent` early-exits
  // when the account has no matching endpoint and never throws.
  // (conversation.created is emitted earlier, right after the thread is
  // opened.)
  if (!job) await announce()
}

/**
 * What the flows did with this message in an attempt that was cut short, or
 * null if it never got to them. They write the message id down before acting.
 */
async function earlierFlowResult(
  accountId: string,
  contactId: string,
  wamid: string,
): Promise<{ consumed: boolean } | null> {
  const { data, error } = await supabaseAdmin()
    .from('flow_run_events')
    .select('flow_run_id, event_type, created_at, flow_runs!inner(account_id, contact_id)')
    .eq('flow_runs.account_id', accountId)
    .eq('flow_runs.contact_id', contactId)
    .in('event_type', ['started', 'reply_received'])
    .eq('payload->>meta_message_id', wamid)
    .limit(1)
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  if (data.event_type === 'started') return { consumed: true }

  // A flow set to ignore what it does not understand leaves it to the rest.
  const { data: ignored, error: ignoredError } = await supabaseAdmin()
    .from('flow_run_events')
    .select('id')
    .eq('flow_run_id', data.flow_run_id)
    .eq('event_type', 'fallback_fired')
    .eq('payload->>action', 'ignore')
    .gte('created_at', data.created_at)
    .limit(1)
  if (ignoredError) throw ignoredError
  return { consumed: ignored.length === 0 }
}

/**
 * Lets the AI take a message again if the attempt that had it was cut short
 * before reserving the send. After that point it may have answered: the turn
 * stays closed and says why.
 */
async function reopenAiTurn(accountId: string, conversationId: string, wamid: string) {
  const cutShort = (values: Record<string, unknown>, reserved: boolean) =>
    supabaseAdmin()
      .from('ai_reply_dispatches')
      .update(values)
      .eq('account_id', accountId)
      .eq('conversation_id', conversationId)
      .eq('source_kind', 'message')
      .eq('source_id', wamid)
      .eq('claimed', true)
      .eq('send_reserved', reserved)
      .is('outcome', null)
  const { error } = await cutShort({ claimed: false }, false)
  if (error) throw error
  const { error: closeError } = await cutShort(
    { outcome: 'failed', error_code: 'interrupted', finished_at: new Date().toISOString() },
    true,
  )
  if (closeError) throw closeError
}

/**
 * The messages.content_type CHECK constraint (widened in migration 010 to
 * add 'interactive' for button/list taps) does not cover every WhatsApp
 * type. Map the rest to the closest allowed value so the INSERT doesn't
 * fail with a constraint error.
 */
function storedContentType(type: string): string {
  const allowed = [
    'text', 'image', 'document', 'audio', 'video',
    'location', 'template', 'interactive',
  ]
  if (allowed.includes(type)) return type
  if (type === 'sticker') return 'image' // stickers are images
  if (type === 'button') return 'interactive' // template quick-reply tap
  return 'text' // reaction, unknown → text fallback
}

/**
 * Store the customer's message and bring its chat up to date in a single
 * database operation (migration 075), so neither can exist without the
 * other. Returns null for a repeated delivery, which has nothing left to do.
 * With `queued`, the job that will attend it is part of the operation (078).
 *
 * `isFirstInboundMessage` also covers a contact added by hand or by CSV who
 * had never written — which new_contact_created wouldn't catch. Of two
 * simultaneous first messages, only one is the first.
 */
async function recordInboundMessage(
  accountId: string,
  turn: Omit<InboundTurn, 'isFirstInboundMessage'>,
  replyToInternalId: string | null,
  queued: boolean,
): Promise<{ isFirstInboundMessage: boolean } | null> {
  const { message } = turn
  const { contentText, mediaUrl, interactiveReplyId } = parseMessageContent(message)
  const row = {
    p_account: accountId,
    p_conversation: turn.conversationId,
    p_wamid: message.id,
    p_at: new Date(parseInt(message.timestamp) * 1000).toISOString(),
    p_content_type: storedContentType(message.type),
    p_content_text: contentText,
    p_preview: contentText || `[${message.type}]`,
    p_media_url: mediaUrl,
    p_reply_to: replyToInternalId,
    p_interactive_reply_id: interactiveReplyId,
  }
  const { data, error } = queued
    ? await supabaseAdmin().rpc('record_inbound_message_job', { ...row, p_kind: TURN_JOB, p_turn: turn })
    : await supabaseAdmin().rpc('record_inbound_message', row)

  if (error) {
    if (error.code === '23505') return null // duplicate delivery; do not dispatch automations twice
    throw error
  }
  return { isFirstInboundMessage: data === true }
}

function parseMessageContent(message: WhatsAppMessage): {
  contentText: string | null
  mediaUrl: string | null
  mediaType: string | null
  /**
   * For interactive button / list replies: the stable id of the tapped
   * option (whatever we put on the button when sending). Used by the
   * Flows engine to advance the per-contact run; persisted to
   * `messages.interactive_reply_id` so the inbox bubble can render the
   * tap with the right affordance. Null for everything else.
   */
  interactiveReplyId: string | null
} {
  // The authenticated webhook already supplies these opaque IDs. Keep the
  // reference without asking Meta first: the viewer resolves the file when
  // it is opened, and a momentary outage must not lose it for good.
  const mediaPath = (id: string) =>
    /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? `/api/whatsapp/media/${id}` : null

  // Default shape — each case overrides only the fields it cares about.
  // Keeps the new `interactiveReplyId` field DRY across every return site.
  const empty = {
    contentText: null,
    mediaUrl: null,
    mediaType: null,
    interactiveReplyId: null,
  }

  switch (message.type) {
    case 'text':
      return { ...empty, contentText: message.text?.body || null }

    case 'image':
      if (message.image?.id) {
        return {
          ...empty,
          contentText: message.image.caption || null,
          mediaUrl: mediaPath(message.image.id),
          mediaType: message.image.mime_type,
        }
      }
      return empty

    case 'video':
      if (message.video?.id) {
        return {
          ...empty,
          contentText: message.video.caption || null,
          mediaUrl: mediaPath(message.video.id),
          mediaType: message.video.mime_type,
        }
      }
      return empty

    case 'document':
      if (message.document?.id) {
        return {
          ...empty,
          contentText:
            message.document.caption || message.document.filename || null,
          mediaUrl: mediaPath(message.document.id),
          mediaType: message.document.mime_type,
        }
      }
      return empty

    case 'audio':
      if (message.audio?.id) {
        return {
          ...empty,
          mediaUrl: mediaPath(message.audio.id),
          mediaType: message.audio.mime_type,
        }
      }
      return empty

    case 'sticker':
      // Stickers are images under the hood. Treat them as such so the
      // MessageBubble renders the <img>. The caller maps the DB
      // content_type to 'image' for the CHECK constraint.
      if (message.sticker?.id) {
        return {
          ...empty,
          mediaUrl: mediaPath(message.sticker.id),
          mediaType: message.sticker.mime_type,
        }
      }
      return empty

    case 'location':
      if (message.location) {
        const loc = message.location
        const locationText = [loc.name, loc.address, `${loc.latitude},${loc.longitude}`]
          .filter(Boolean)
          .join(' - ')
        return { ...empty, contentText: locationText }
      }
      return empty

    case 'reaction':
      return { ...empty, contentText: message.reaction?.emoji || null }

    case 'interactive': {
      // The customer tapped a reply button or a list row on a message
      // we previously sent. Meta delivers `interactive.button_reply` for
      // 3-button messages and `interactive.list_reply` for list messages.
      // Use the human-readable title as contentText so the inbox bubble
      // renders the tap legibly ("Existing customer"), and stash the
      // stable id separately so the Flows engine can route on it.
      const reply =
        message.interactive?.button_reply ?? message.interactive?.list_reply
      if (reply?.id) {
        return {
          ...empty,
          contentText: reply.title || reply.id,
          interactiveReplyId: reply.id,
        }
      }
      return { ...empty, contentText: '[Interactive reply]' }
    }

    case 'button': {
      // Quick-reply tap on a template. `payload` is the stable value to
      // route on and `text` the visible label; a template may carry only
      // one of them.
      const payload = message.button?.payload || null
      const label = message.button?.text || null
      return {
        ...empty,
        contentText: label || payload || '[Interactive reply]',
        interactiveReplyId: payload || label,
      }
    }

    default:
      return {
        ...empty,
        contentText: `[Unsupported message type: ${message.type}]`,
      }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ContactRow = any

interface ContactOutcome {
  contact: ContactRow
  /** True when this call created the row; drives new_contact_created
   *  automation dispatch in processMessage. */
  wasCreated: boolean
}

interface Sender {
  /** Digits only; '' when Meta withheld the number. */
  phone: string
  /** Meta's business-scoped id, when the payload has one. */
  userId: string | null
  /**
   * Contact id for a sender known by something other than a phone. Being
   * derived from that identity, the primary key does for them what the
   * unique index on `phone_normalized` does for numbers: repeated and
   * simultaneous deliveries land on one contact.
   */
  contactId: string | null
  /** Profile name, or ''. */
  name: string
  /** Labels we put on the contact while its profile has no name. */
  fallbackNames: string[]
}

export function resolveSender(
  accountId: string,
  message: WhatsAppMessage,
  contact: WhatsAppContact | undefined,
): Sender {
  // `message.from` is authoritative; the paired contact's `wa_id` is the
  // same number and covers a payload that omits `from`.
  const phone =
    normalizePhone(message.from ?? '') || normalizePhone(contact?.wa_id ?? '')
  // With a number, `contact` may be a positional guess, so its id is only
  // trusted for a sender who has nothing else.
  const userId =
    message.from_user_id?.trim() || (!phone && contact?.user_id?.trim()) || null
  const username = contact?.profile?.username?.trim().replace(/^@/, '')
  // The message's own id as a last resort: one chat per message, never two
  // strangers in the same one.
  const key = userId ? `user:${userId}` : phone ? null : `message:${message.id}`

  return {
    phone,
    userId,
    contactId: key && derivedContactId(accountId, key),
    name: contact?.profile?.name?.trim() ?? '',
    fallbackNames: [username && `@${username}`, userId, 'WhatsApp'].filter(
      (label): label is string => !!label,
    ),
  }
}

/** Stable UUID (version 8, RFC 9562) for an identity within an account. */
function derivedContactId(accountId: string, key: string): string {
  const bytes = createHash('sha256')
    .update(`${accountId}:${key}`)
    .digest()
    .subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x80
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  return bytes
    .toString('hex')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

async function findSenderContact(
  accountId: string,
  sender: Sender,
): Promise<ContactRow | null> {
  // By phone first. The shared helper pre-filters in SQL by the
  // last-8-digit suffix (so we don't pull every contact on every inbound
  // message) then applies the strict `phonesMatch` in JS on the small
  // candidate set. The same helper backs the manual contact form and CSV
  // import, so all paths agree on what "same number" means (issue #212).
  const byPhone = await findExistingContact(
    supabaseAdmin(),
    accountId,
    sender.phone,
  )
  if (byPhone || !sender.contactId) return byPhone

  const { data, error } = await supabaseAdmin()
    .from('contacts')
    .select('*')
    .eq('account_id', accountId)
    .eq('id', sender.contactId)
    .maybeSingle()
  if (error) log.error('contact.lookup_failed', { error })
  // Writing from another number than the one saved makes it another
  // contact, as always: answering the saved one could reach someone else.
  const saved = normalizePhone(data?.phone ?? '')
  if (saved && sender.phone && !phonesMatch(saved, sender.phone)) return null
  return data ?? null
}

/** False while the contact only carries its number or a label of ours. */
function hasOwnName(contact: ContactRow, sender: Sender): boolean {
  const name = (contact.name ?? '').trim()
  if (!name || sender.fallbackNames.includes(name)) return false
  // Usernames change, so an old `@handle` of ours may not be in the list.
  if (contact.id === sender.contactId && /^@\S+$/.test(name)) return false
  const looksLikePhone = /^[\d\s()+.-]+$/.test(name)
  return !(looksLikePhone && phonesMatch(name, contact.phone ?? ''))
}

async function findOrCreateContact(
  accountId: string,
  configOwnerUserId: string,
  sender: Sender
): Promise<ContactOutcome> {
  const existingContact = await findSenderContact(accountId, sender)

  if (existingContact) {
    // Only fill what is missing: a name the team wrote or imported wins
    // over the WhatsApp profile, and so does a number already saved.
    const patch: { name?: string; phone?: string } = {}
    if (sender.name && !hasOwnName(existingContact, sender)) {
      patch.name = sender.name
    }
    if (sender.phone && !normalizePhone(existingContact.phone ?? '')) {
      patch.phone = sender.phone
    }
    if (Object.keys(patch).length > 0) {
      const { error } = await supabaseAdmin()
        .from('contacts')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', existingContact.id)
      if (error) log.error('contact.not_completed', { error })
      else Object.assign(existingContact, patch)
    }
    return { contact: existingContact, wasCreated: false }
  }

  // Create new contact. account_id is the tenancy column;
  // user_id is the NOT NULL FK audit column (no inbound message
  // has a single "user who created" it — we attribute to the
  // WhatsApp config owner as a stable default).
  const { data: newContact, error: createError } = await supabaseAdmin()
    .from('contacts')
    .insert({
      ...(sender.contactId ? { id: sender.contactId } : {}),
      account_id: accountId,
      user_id: configOwnerUserId,
      // '' without a number: the column is NOT NULL, and the unique index
      // leaves empty values out.
      phone: sender.phone,
      name: sender.name || sender.phone || sender.fallbackNames[0],
    })
    .select()
    .single()

  if (createError) {
    // Lost a race: a concurrent inbound delivery (or another path)
    // created this contact between our lookup and insert, and the
    // unique index (migration 022) or the primary key rejected the
    // duplicate. Re-resolve the existing row instead of dropping the message.
    if (isUniqueViolation(createError)) {
      const raced = await findSenderContact(accountId, sender)
      if (raced) return { contact: raced, wasCreated: false }
      // The derived id is taken by a contact that isn't this sender's.
      if (sender.contactId) {
        return findOrCreateContact(accountId, configOwnerUserId, {
          ...sender,
          contactId: null,
        })
      }
    }
    throw createError
  }

  return { contact: newContact, wasCreated: true }
}
