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
import { supabaseAdmin } from '@/lib/supabase/admin'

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

export interface WhatsAppWebhookEntry {
  id: string
  changes: Array<{
    value: {
      messaging_product: string
      metadata: {
        display_phone_number: string
        phone_number_id: string
      }
      contacts?: WhatsAppContact[]
      messages?: WhatsAppMessage[]
      calls?: WhatsAppCall[]
      statuses?: Array<{
        id: string
        status: string
        timestamp: string
        recipient_id: string
      }>
    }
    field: string
  }>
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
   * that account.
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
  const automations: Promise<void>[] = []
  try {
    await processEntries(body, options, automations)
  } finally {
    await Promise.all(automations)
  }
}

async function processEntries(
  body: { entry?: WhatsAppWebhookEntry[] },
  options: ProcessWebhookOptions,
  automations: Promise<void>[],
) {
  if (!body.entry) return

  for (const entry of body.entry) {
    for (const change of entry.changes) {
      // Template-lifecycle events (status / quality / components
      // updates from Meta) come in on a different change.field and
      // have a different value shape — route them through the
      // dedicated handler. Skip the messaging branches below so we
      // don't try to read message-shaped fields off a template event.
      if (isTemplateWebhookField(change.field)) {
        await handleTemplateWebhookChange(
          { field: change.field, value: change.value as unknown },
          supabaseAdmin(),
        )
        continue
      }

      const value = change.value
      const phoneNumberId = value.metadata?.phone_number_id

      if (options.isEntryAuthorized && phoneNumberId) {
        const authorized = await options.isEntryAuthorized(phoneNumberId)
        if (!authorized) {
          console.warn(
            '[webhook] entry rejected — phone_number_id does not belong to the app secret that signed this delivery:',
            phoneNumberId,
          )
          continue
        }
      }

      // Find user's config by phone_number_id.
      if (!phoneNumberId) continue

      const { data: configRows, error: configError } = await supabaseAdmin()
        .from('whatsapp_config')
        .select('*')
        .eq('phone_number_id', phoneNumberId)

      if (configError) {
        console.error(
          'Error fetching whatsapp_config for phone_number_id:',
          phoneNumberId,
          configError
        )
        continue
      }

      if (!configRows || configRows.length === 0) {
        console.error('No config found for phone_number_id:', phoneNumberId)
        continue
      }

      if (configRows.length > 1) {
        console.error(
          `Multiple configs (${configRows.length}) found for phone_number_id:`,
          phoneNumberId,
          '— inbound message dropped. Resolve duplicates so each number maps to a single account.',
          'Account owners:',
          configRows.map((r: { account_id: string; user_id: string }) => `${r.account_id} (admin ${r.user_id})`)
        )
        continue
      }

      const config = configRows[0]
      const accountId = config.account_id

      // Handle status updates. Call progress also uses `statuses`.
      if (value.statuses && !isCallsWebhookField(change.field)) {
        for (const status of value.statuses) {
          await handleStatusUpdate(status)
        }
      }

      // Handle call events
      if (isCallsWebhookField(change.field)) {
        if ((value.calls?.length || value.statuses?.length) && (!config.meta_app_secret_encrypted || options.isEntryAuthorized)) {
          await handleCallsWebhookChange(
            accountId,
            change as WhatsAppCallsWebhookChange
          )
        }
        if (!value.messages?.length) continue
      }

      // Handle incoming messages.
      if (!value.messages?.length) continue

      for (let i = 0; i < value.messages.length; i++) {
        const message = value.messages[i]
        const contact = matchContactForMessage(value.contacts, message, i)

        // One message's own try/catch, not just the outer processWebhook
        // one. Meta batches multiple customers' messages into a single
        // delivery, so an unhandled exception here used to take every
        // other message in the same webhook call down with it — a
        // malformed payload for one lead silently dropped every other
        // lead who happened to write in the same batch. Logging the wamid
        // and phone number is what the original incident lacked: the only
        // trace was a bare "Error processing webhook" with no way to tell
        // which conversation it belonged to.
        if (message.interactive?.type === 'call_permission_reply') {
          const reply = message.interactive.call_permission_reply
          const recipient = (message.from ?? contact?.wa_id ?? '').replace(/\D/g, '')
          const seconds = Number(message.timestamp)
          if ((!config.meta_app_secret_encrypted || options.isEntryAuthorized) && /^[1-9]\d{6,14}$/.test(recipient) &&
            reply && (reply.response === 'accept' || reply.response === 'reject') &&
            Number.isFinite(seconds) && seconds > 0 && seconds * 1000 < Date.now() + 60000) {
            const { error } = await supabaseAdmin().rpc('record_whatsapp_call_grant', {
              p_account: accountId, p_line: phoneNumberId, p_recipient: recipient,
              p_message: message.id, p_granted: reply.response === 'accept' && reply.is_permanent === true,
              p_at: new Date(seconds * 1000).toISOString(),
            })
            if (error) console.error('[calls] Permission evidence could not be recorded')
          }
          continue
        }
        try {
          await processMessage(
            message,
            contact,
            // Tenancy — drives every contact / conversation lookup
            // and the engines' active-row dispatch.
            config.account_id,
            // Audit / sender-of-record — used as the user_id on row
            // inserts that need it for NOT NULL FK compliance. Always
            // the admin who saved the WhatsApp config.
            config.user_id,
            automations
          )
        } catch (err) {
          console.error(
            '[webhook] processMessage failed — message dropped:',
            { wamid: message?.id, from: message?.from, phoneNumberId },
            err,
          )
        }
      }
    }
  }
}

// The happy-path status ladder — pending → sent → delivered → read →
// replied. Webhook replays must never regress a recipient back down
// this ladder.
//
// `failed` is NOT on this ladder. It's a terminal side branch that is
// only valid from the early states (pending / sent) — once Meta has
// delivered or the user has read or replied, a later "failed" status
// event is a bug in Meta's pipeline or a spoof attempt and must be
// ignored.
const RECIPIENT_STATUS_LADDER = [
  'pending',
  'sent',
  'delivered',
  'read',
  'replied',
] as const

function ladderLevel(s: string): number {
  const idx = (RECIPIENT_STATUS_LADDER as readonly string[]).indexOf(s)
  return idx < 0 ? -1 : idx
}

/**
 * Can a recipient transition from `current` to `incoming`?
 *   - Along the ladder, only forward moves are allowed.
 *   - `failed` is accepted only from `pending` or `sent`; it's refused
 *     once the recipient has reached any of the success states.
 */
function isValidStatusTransition(current: string, incoming: string): boolean {
  if (incoming === 'failed') {
    return current === 'pending' || current === 'sent'
  }
  if (current === 'failed') {
    return false // failed is terminal
  }
  const ci = ladderLevel(current)
  const ii = ladderLevel(incoming)
  if (ii < 0) return false // unknown incoming status
  if (ci < 0) return true // unknown current — accept anything on the ladder
  return ii > ci
}

async function handleStatusUpdate(status: {
  id: string
  status: string
  timestamp: string
  recipient_id: string
}) {
  // 1) Mirror onto messages (legacy behavior) — Meta's status values
  //    already match the CHECK constraint on messages.status. No
  //    `.select()`: message_id is NOT unique (migration 009 — Meta ids
  //    repeat across numbers), so this updates 0..N rows and must not
  //    assume a single row.
  const { error: msgErr } = await supabaseAdmin()
    .from('messages')
    .update({ status: status.status })
    .eq('message_id', status.id)

  if (msgErr) {
    console.error('Error updating message status:', msgErr)
  }

  // Webhook fan-out for this status change happens at the END of this
  // handler (after the broadcast mirror below), so a slow subscriber
  // endpoint can't delay the broadcast_recipients update.

  // 2) Mirror onto broadcast_recipients via whatsapp_message_id
  //    (added in migration 003). The aggregate trigger on
  //    broadcast_recipients re-derives the parent broadcast's
  //    sent/delivered/read/failed counts automatically.
  const tsIso = new Date(parseInt(status.timestamp) * 1000).toISOString()

  const { data: recipient, error: recFetchErr } = await supabaseAdmin()
    .from('broadcast_recipients')
    .select('id, status')
    .eq('whatsapp_message_id', status.id)
    .maybeSingle()

  if (recFetchErr) {
    console.error('Error fetching broadcast recipient:', recFetchErr)
  } else if (
    recipient &&
    // Guard transitions — forward-only on the success ladder, and
    // `failed` only from pre-delivered states.
    isValidStatusTransition(recipient.status, status.status)
  ) {
    const update: Record<string, unknown> = { status: status.status }
    if (status.status === 'sent' && !('sent_at' in update)) update.sent_at = tsIso
    if (status.status === 'delivered') update.delivered_at = tsIso
    if (status.status === 'read') update.read_at = tsIso

    const { error: recUpdateErr } = await supabaseAdmin()
      .from('broadcast_recipients')
      .update(update)
      .eq('id', recipient.id)

    if (recUpdateErr) {
      console.error('Error updating broadcast recipient status:', recUpdateErr)
    }
  }

  // 3) Webhook fan-out for messages we store (inbox / API sends).
  //    Runs last so a slow subscriber can't delay the mirrors above.
  //    Bounded to one row (message_id isn't unique) purely to resolve
  //    the owning account for delivery.
  const { data: msgRow } = await supabaseAdmin()
    .from('messages')
    .select('conversation_id, conversations(account_id)')
    .eq('message_id', status.id)
    .limit(1)
    .maybeSingle()

  if (msgRow) {
    // The embedded `conversations(account_id)` relation is to-one (every
    // message has exactly one conversation via conversation_id), but the
    // untyped client can't express that cardinality, so it infers an
    // array shape here. Cast through `unknown` — same runtime value the
    // route handled before this pipeline moved out of `route.ts`, where
    // the client's `any` typing masked the mismatch entirely.
    const conv = msgRow.conversations as unknown as { account_id: string } | null
    const accountId = conv?.account_id
    if (accountId) {
      await dispatchWebhookEvent(
        supabaseAdmin(),
        accountId,
        'message.status_updated',
        {
          whatsapp_message_id: status.id,
          conversation_id: msgRow.conversation_id,
          status: status.status,
        }
      )
    }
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

    if (error || !recs || recs.length === 0) return

    const row = recs[0]
    const { error: updErr } = await supabaseAdmin()
      .from('broadcast_recipients')
      .update({ status: 'replied', replied_at: new Date().toISOString() })
      .eq('id', row.id)

    if (updErr) {
      console.error('Error marking broadcast recipient replied:', updErr)
    }
  } catch (err) {
    console.error('flagBroadcastReplyIfAny failed:', err)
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
  if (error) {
    console.error('[webhook] lookupInternalIdByMetaId failed:', error.message)
    return null
  }
  return data?.id ?? null
}

/**
 * Persist an inbound reaction. WhatsApp reactions are not new messages —
 * they're per-(target, actor) state. We upsert / delete on
 * `message_reactions`, never write a row into `messages`.
 *
 * Best-effort: a missing parent (we never received it) is logged and
 * skipped so the webhook still acks 200 to Meta.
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
    console.warn(
      '[webhook] reaction target message not found; skipping',
      reaction.message_id
    )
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
    if (delError) {
      console.error('[webhook] reaction delete failed:', delError.message)
    }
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
  if (upsertError) {
    console.error('[webhook] reaction upsert failed:', upsertError.message)
  }
}

async function processMessage(
  message: WhatsAppMessage,
  contact: WhatsAppContact | undefined,
  // Tenancy. Resolved from the matched whatsapp_config row; every
  // contact / conversation / message row created downstream is
  // stamped with this so any member of the account can see it.
  accountId: string,
  // Sender-of-record for inserts that need a NOT NULL user_id FK
  // (contacts, conversations). Always the admin who saved the
  // WhatsApp config; the choice is arbitrary post-017 but stable.
  configOwnerUserId: string,
  // Automations started here and awaited by `processWebhook`.
  automations: Promise<void>[]
) {
  const isUnsupported = message.type === 'unsupported' || message.type === 'unknown'
  const subtype = message.unsupported?.type
  const isAlbumNotice = isUnsupported && subtype === 'album'
  if (isUnsupported) {
    const errorCode = Array.isArray(message.errors)
      ? message.errors.find((error) => Number.isSafeInteger(error?.code))?.code
      : undefined
    console.info('[webhook] Meta unsupported message', {
      accountId,
      messageRef: typeof message.id === 'string'
        ? createHash('sha256').update(message.id).digest('hex').slice(0, 16)
        : null,
      subtype: typeof subtype === 'string' && /^[a-z][a-z0-9_]{0,47}$/.test(subtype) ? subtype : null,
      errorCode: errorCode ?? null,
    })
    // WhatsApp sends the album's photos and videos as separate messages.
    // Only take the attribution path when the notice itself carries a referral.
    if (isAlbumNotice && !message.referral) return
  }

  const sender = resolveSender(accountId, message, contact)
  if (!sender.phone && !sender.userId) {
    // Nothing says who wrote. The message is kept in a chat of its own;
    // a reaction has no text to keep and no chat to belong to.
    console.error('[webhook] payload identifies no sender:', {
      wamid: message.id,
      type: message.type,
      fields: Object.keys(message),
    })
    if (message.type === 'reaction') return
  }

  // Find or create contact
  const contactOutcome = await findOrCreateContact(
    accountId,
    configOwnerUserId,
    sender
  )
  if (!contactOutcome) return
  const contactRecord = contactOutcome.contact

  // Find or create conversation
  const convResult = await findOrCreateConversation(
    accountId,
    configOwnerUserId,
    contactRecord.id
  )
  if (!convResult) return
  const conversation = convResult.conversation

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
    console.error('[attribution] capture failed:', error)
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
      console.error('[attribution] tracked-link capture failed:', error)
      return null
    })
  }

  // Emit conversation.created as soon as the thread is opened — BEFORE
  // the reaction short-circuit below — so a conversation first opened by
  // a reaction still fires the event, and a subscriber always sees the
  // thread open before its first message.received.
  if (convResult.created) {
    await dispatchWebhookEvent(supabaseAdmin(), accountId, 'conversation.created', {
      conversation_id: conversation.id,
      contact_id: contactRecord.id,
    })
  }

  if (isAlbumNotice) return

  // Reactions short-circuit here — they aren't messages. We never insert
  // into `messages`, never bump unread_count, never update last_message_text.
  // Done before parseMessageContent so the media-URL fetch is skipped.
  if (message.type === 'reaction') {
    await handleReaction(message, conversation.id, contactRecord.id)
    return
  }

  // Parse message content based on type
  const { contentText, mediaUrl, mediaType, interactiveReplyId } =
    parseMessageContent(message)

  // Resolve swipe-reply context if present. A missing parent is fine —
  // we just store NULL and the UI renders the message without a quote.
  let replyToInternalId: string | null = null
  if (message.context?.id) {
    replyToInternalId = await lookupInternalIdByMetaId(
      message.context.id,
      conversation.id
    )
    if (!replyToInternalId) {
      console.warn(
        '[webhook] reply context parent not found:',
        message.context.id
      )
    }
  }

  // Insert message — field names MUST match the messages table schema
  // (see supabase/migrations/001_initial_schema.sql):
  //   conversation_id, sender_type, content_type, content_text,
  //   media_url, template_name, message_id, status, created_at
  // The messages.content_type CHECK constraint (widened in migration 010
  // to add 'interactive' for button/list taps) allows:
  //   text, image, document, audio, video, location, template, interactive
  // Map incoming WhatsApp types that aren't in that list to the closest
  // allowed value so the INSERT doesn't fail with a constraint error.
  const ALLOWED_CONTENT_TYPES = new Set([
    'text', 'image', 'document', 'audio', 'video',
    'location', 'template', 'interactive',
  ])
  const contentType = ALLOWED_CONTENT_TYPES.has(message.type)
    ? message.type
    : message.type === 'sticker'
      ? 'image'   // stickers are images
      : message.type === 'button'
        ? 'interactive' // template quick-reply tap
        : 'text'  // reaction, unknown → text fallback

  // Determine whether this is the contact's very first inbound message
  // BEFORE we insert, so the count is accurate. Covers the case where
  // the contact row already exists (manual add / CSV import) but they've
  // never messaged us before — which new_contact_created wouldn't catch.
  const { count: priorCustomerMsgCount } = await supabaseAdmin()
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversation.id)
    .eq('sender_type', 'customer')
  const isFirstInboundMessage = (priorCustomerMsgCount ?? 0) === 0

  const { error: msgError } = await supabaseAdmin().from('messages').insert({
    conversation_id: conversation.id,
    sender_type: 'customer',
    content_type: contentType,
    content_text: contentText,
    media_url: mediaUrl,
    message_id: message.id,
    status: 'delivered',
    created_at: new Date(parseInt(message.timestamp) * 1000).toISOString(),
    reply_to_message_id: replyToInternalId,
    // Only populated for content_type='interactive'. Migration 010 added
    // the column; null for every other content_type so existing inserts
    // behave identically.
    interactive_reply_id: interactiveReplyId,
  })

  if (msgError) {
    if (msgError.code === '23505') return // duplicate delivery; do not dispatch automations twice
    console.error('Error inserting message:', msgError)
    return
  }

  // Update conversation
  const { error: convError } = await supabaseAdmin()
    .from('conversations')
    .update({
      last_message_text: contentText || `[${message.type}]`,
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversation.id)

  if (convError) {
    console.error('Error updating conversation:', convError)
  }

  // A customer who writes again ends the snooze: the team postponed the
  // chat waiting for them. Filtered in the statement rather than on the row
  // read above, because an agent can snooze while we fetch media. Other
  // pending or closed conversations keep their status.
  const { error: snoozeError } = await supabaseAdmin()
    .from('conversations')
    .update({ status: 'open', snoozed_until: null })
    .eq('id', conversation.id)
    .eq('status', 'pending')
    .not('snoozed_until', 'is', null)
  if (snoozeError) {
    console.error('Error reopening snoozed conversation:', snoozeError)
  }

  await sendAccountPush({
    accountId,
    userIds: conversation.assigned_agent_id ? [conversation.assigned_agent_id] : undefined,
    kind: 'message',
    conversationId: conversation.id,
  })

  // If this contact was a recent broadcast recipient, flag the reply
  // so the broadcast's `replied_count` advances (via the aggregate
  // trigger installed in migration 003).
  await flagBroadcastReplyIfAny(accountId, contactRecord.id)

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
  const canReply = Boolean(normalizePhone(contactRecord.phone ?? ''))
  const flowResult = canReply
    ? await dispatchInboundToFlows({
        accountId,
        userId: configOwnerUserId,
        contactId: contactRecord.id,
        conversationId: conversation.id,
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
    : { consumed: false }
  const flowConsumed = flowResult.consumed

  // Fire any automations that react to this webhook event. All dispatches
  // run here (not earlier) so the contact, conversation, and inbound
  // message all exist before any step — including send_message — runs.
  // Not awaited here, so a slow one doesn't hold back the AI reply or the
  // next message; `processWebhook` waits for all of them before resolving.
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
  if (contactOutcome.wasCreated) automationTriggers.unshift('new_contact_created')
  if (isFirstInboundMessage) automationTriggers.unshift('first_inbound_message')
  // The WhatsApp intake cannot change the sales pipeline in an account
  // using AI quoting, including when a deterministic responder runs first.
  const commercialIntake = automationTriggers.length > 0 && await isCommercialIntake(accountId)
  for (const triggerType of automationTriggers) {
    automations.push(runAutomationsForTrigger({
      accountId,
      triggerType,
      contactId: contactRecord.id,
      context: {
        commercial_intake: commercialIntake,
        message_text: inboundText,
        conversation_id: conversation.id,
        // Only set on interactive taps; drives the interactive_reply
        // trigger's exact-id match.
        interactive_reply_id: interactiveReplyId ?? undefined,
      },
    }).catch((err) => console.error('[automations] dispatch failed:', err)))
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
    await dispatchInboundToAiReply({
      accountId,
      conversationId: conversation.id,
      contactId: contactRecord.id,
      configOwnerUserId,
      source: { kind: 'message', id: message.id, activityAt: new Date(Number(message.timestamp) * 1000).toISOString() },
      inboundMedia,
    })
  }

  // message.received webhook (public API). Awaited — not fire-and-forget
  // — because we're inside the route's `after()` block, which only keeps
  // the function alive for promises it can see; a detached promise could
  // be frozen before it delivers. `dispatchWebhookEvent` early-exits
  // when the account has no matching endpoint and never throws.
  // (conversation.created is emitted earlier, right after the thread is
  // opened.)
  await dispatchWebhookEvent(supabaseAdmin(), accountId, 'message.received', {
    conversation_id: conversation.id,
    contact_id: contactRecord.id,
    whatsapp_message_id: message.id,
    content_type: contentType,
    text: contentText,
  })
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

function resolveSender(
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
  if (error) console.error('Error finding contact by sender id:', error)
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
): Promise<ContactOutcome | null> {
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
      if (error) console.error('Error completing contact:', error)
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
    console.error('Error creating contact:', createError)
    return null
  }

  return { contact: newContact, wasCreated: true }
}

async function findOrCreateConversation(
  accountId: string,
  configOwnerUserId: string,
  contactId: string,
) {
  // Look for an existing conversation in this account, oldest-first.
  //
  // We deliberately do NOT use `.single()` here. `.single()` errors on
  // *both* 0 rows and ≥2 rows, and the old code treated any error as
  // "none found" and inserted a new row. So once two conversations
  // existed for a contact (from a race — Meta retries a delivery, or a
  // batch fans out to concurrent runs), every subsequent inbound
  // message errored on the lookup and created yet another conversation,
  // snowballing into a wall of duplicate chats (issue #363).
  //
  // Ordering oldest-first and taking one row makes the lookup resolve to
  // the same canonical survivor the dedup migration (036) keeps, so any
  // pre-existing duplicates converge instead of compounding.
  const { data: existingRows, error: findError } = await supabaseAdmin()
    .from('conversations')
    .select('*')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: true })
    .limit(1)

  if (findError) {
    console.error('Error finding conversation:', findError)
    return null
  }

  if (existingRows && existingRows.length > 0) {
    return { conversation: existingRows[0], created: false }
  }

  // Create new conversation. Same tenancy + audit split as
  // findOrCreateContact above.
  const { data: newConv, error: createError } = await supabaseAdmin()
    .from('conversations')
    .insert({
      account_id: accountId,
      user_id: configOwnerUserId,
      contact_id: contactId,
    })
    .select()
    .single()

  if (createError) {
    // Lost a race: a concurrent inbound delivery created the
    // conversation between our lookup and insert, and the unique index
    // (migration 036) rejected the duplicate. Re-resolve the winning
    // row instead of dropping the message — mirrors findOrCreateContact.
    if (isUniqueViolation(createError)) {
      const { data: raced } = await supabaseAdmin()
        .from('conversations')
        .select('*')
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .order('created_at', { ascending: true })
        .limit(1)
      if (raced && raced.length > 0) {
        return { conversation: raced[0], created: false }
      }
    }
    console.error('Error creating conversation:', createError)
    return null
  }

  return { conversation: newConv, created: true }
}
