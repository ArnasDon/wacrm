import {
  sendInteractiveButtons,
  sendInteractiveList,
  sendMediaMessage,
  sendTextMessage,
  type InteractiveButton,
  type InteractiveListSection,
  type MediaKind,
  type MetaSendResult,
} from '@/lib/whatsapp/meta-api'
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  persistBotMessage,
  resolveEngineRecipient,
  sendWithPhoneVariants,
} from '@/lib/whatsapp/engine-send'
import { supabaseAdmin } from './admin-client'
import { getT } from '@/lib/i18n/translate'

const t = getT('LibErrors')

// Flows-side Meta sender. Shared send plumbing lives in
// src/lib/whatsapp/engine-send.ts.

/**
 * Resolve the account's Meta sending credentials: the phone number id
 * plus the DECRYPTED access token from `whatsapp_config`. The single
 * home for that decrypt step — callers outside this file (the AI
 * auto-reply's typing indicator) reuse it rather than growing a copy.
 */
export async function loadAccountMetaCredentials(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
): Promise<{ phoneNumberId: string; accessToken: string }> {
  const { data: config, error: configErr } = await db
    .from('whatsapp_config')
    .select('phone_number_id, access_token')
    .eq('account_id', accountId)
    .single()
  if (configErr || !config) {
    throw new Error(t('send.notConfigured'))
  }
  return {
    phoneNumberId: config.phone_number_id,
    accessToken: decrypt(config.access_token),
  }
}

interface EngineSendTargetArgs {
  accountId: string
  conversationId: string
  contactId: string
}

/** Resolve recipient → load credentials → send with phone variants → persist. */
async function engineSendBase(
  args: EngineSendTargetArgs,
  send: (
    creds: { phoneNumberId: string; accessToken: string },
    phone: string,
  ) => Promise<MetaSendResult>,
  message: (waMessageId: string) => {
    row: Record<string, unknown>
    lastMessageText: string
  },
): Promise<{ whatsapp_message_id: string }> {
  const db = supabaseAdmin()

  const recipient = await resolveEngineRecipient(db, args)

  const creds = await loadAccountMetaCredentials(db, args.accountId)

  const waMessageId = await sendWithPhoneVariants(
    db,
    recipient,
    async (phone) => {
      const r = await send(creds, phone)
      return r.messageId
    },
  )

  await persistBotMessage(db, {
    accountId: args.accountId,
    conversationId: args.conversationId,
    ...message(waMessageId),
  })

  return { whatsapp_message_id: waMessageId }
}

interface SendTextEngineArgs {
  /** Account-level tenancy key. Drives contact + whatsapp_config
   *  lookups so a flow authored by user A still sends through the
   *  WhatsApp number user B saved on the same account. */
  accountId: string
  /** Original author of the flow — used for INSERT audit columns
   *  and for resolving the agent's identity in logs. Not consulted
   *  for tenancy. */
  userId: string
  conversationId: string
  contactId: string
  text: string
  /** Marks the persisted message row `ai_generated = true` so the inbox
   *  badges it as an AI reply. Only the auto-reply bot sets this;
   *  deterministic Flow/automation sends leave it false. */
  aiGenerated?: boolean
}

/**
 * Send a plain-text WhatsApp message from the Flows engine.
 *
 * Used by the runner's `send_message` and `collect_input` nodes —
 * both prompt the customer with text and either auto-advance (the
 * send_message case) or suspend awaiting a text reply (collect_input).
 */
export async function engineSendText(
  args: SendTextEngineArgs,
): Promise<{ whatsapp_message_id: string }> {
  const db = supabaseAdmin()

  // Website live-chat threads have no Meta recipient — persist the bot
  // message only (DaniConnect Slice A). WhatsApp conversations keep the
  // existing Meta send path.
  const { data: conv } = await db
    .from('conversations')
    .select('channel')
    .eq('id', args.conversationId)
    .eq('account_id', args.accountId)
    .maybeSingle()

  if (conv?.channel === 'website') {
    const syntheticId = `web_${crypto.randomUUID()}`
    await persistBotMessage(db, {
      accountId: args.accountId,
      conversationId: args.conversationId,
      row: {
        content_type: 'text',
        content_text: args.text,
        message_id: syntheticId,
        status: 'sent',
        ai_generated: args.aiGenerated ?? false,
      },
      lastMessageText: args.text,
    })
    return { whatsapp_message_id: syntheticId }
  }

  return engineSendBase(
    args,
    ({ phoneNumberId, accessToken }, phone) =>
      sendTextMessage({
        phoneNumberId,
        accessToken,
        to: phone,
        text: args.text,
      }),
    (waMessageId) => ({
      row: {
        content_type: 'text',
        content_text: args.text,
        message_id: waMessageId,
        status: 'sent',
        ai_generated: args.aiGenerated ?? false,
      },
      lastMessageText: args.text,
    }),
  )
}

interface SendMediaEngineArgs {
  accountId: string
  userId: string
  conversationId: string
  contactId: string
  kind: MediaKind
  link: string
  caption?: string
  /** Document-only; ignored by Meta for image/video. */
  filename?: string
}

/**
 * Send an image / video / document from the Flows engine.
 *
 * Used by the runner's `send_media` node. Auto-advances after the
 * send lands (same suspend semantics as send_message). Same
 * phone-variant retry + DB persistence as the text/interactive
 * senders; persists the outgoing message with `content_type` matching
 * the media kind so the inbox renders the right preview.
 */
export async function engineSendMedia(
  args: SendMediaEngineArgs,
): Promise<{ whatsapp_message_id: string }> {
  return engineSendBase(
    args,
    ({ phoneNumberId, accessToken }, phone) =>
      sendMediaMessage({
        phoneNumberId,
        accessToken,
        to: phone,
        accountId: args.accountId,
        kind: args.kind,
        link: args.link,
        caption: args.caption,
        filename: args.filename,
      }),
    (waMessageId) => {
      // Media content types are allowed since migrations 001/010; the
      // caption doubles as the conversation preview.
      const preview = args.caption?.trim() || `[${args.kind}]`
      return {
        row: {
          content_type: args.kind,
          content_text: args.caption ?? null,
          message_id: waMessageId,
          status: 'sent',
        },
        lastMessageText: preview,
      }
    },
  )
}

interface SendInteractiveButtonsEngineArgs {
  accountId: string
  userId: string
  conversationId: string
  contactId: string
  bodyText: string
  buttons: InteractiveButton[]
  headerText?: string
  footerText?: string
}

interface SendInteractiveListEngineArgs {
  accountId: string
  userId: string
  conversationId: string
  contactId: string
  bodyText: string
  buttonLabel: string
  sections: InteractiveListSection[]
  headerText?: string
  footerText?: string
}

/**
 * Send an interactive-button WhatsApp message from the Flows engine.
 *
 * Persists the outgoing message to `messages` with
 * `content_type='interactive'` and `sender_type='bot'` so the inbox
 * surfaces it with the "Button reply" affordance and the conversation
 * thread reflects the bot's prompt.
 *
 * Returns the Meta message id so the caller (engine) can stash it on
 * the `flow_runs.last_prompt_message_id` field for later reference.
 */
export async function engineSendInteractiveButtons(
  args: SendInteractiveButtonsEngineArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendInteractiveViaMeta({ ...args, kind: 'buttons' })
}

/**
 * Send an interactive-list WhatsApp message from the Flows engine.
 * Used when the flow needs more than 3 options (Meta's button cap).
 */
export async function engineSendInteractiveList(
  args: SendInteractiveListEngineArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendInteractiveViaMeta({ ...args, kind: 'list' })
}

type SendInput =
  | (SendInteractiveButtonsEngineArgs & { kind: 'buttons' })
  | (SendInteractiveListEngineArgs & { kind: 'list' })

async function sendInteractiveViaMeta(
  input: SendInput,
): Promise<{ whatsapp_message_id: string }> {
  return engineSendBase(
    input,
    ({ phoneNumberId, accessToken }, phone) => {
      if (input.kind === 'buttons') {
        return sendInteractiveButtons({
          phoneNumberId,
          accessToken,
          to: phone,
          bodyText: input.bodyText,
          buttons: input.buttons,
          headerText: input.headerText,
          footerText: input.footerText,
        })
      }
      return sendInteractiveList({
        phoneNumberId,
        accessToken,
        to: phone,
        bodyText: input.bodyText,
        buttonLabel: input.buttonLabel,
        sections: input.sections,
        headerText: input.headerText,
        footerText: input.footerText,
      })
    },
    (waMessageId) => {
      // interactive_reply_id stays unset (the webhook fills it on the
      // customer's tap); the payload is stored so the inbox can re-render it.
      const interactivePayload: InteractiveMessagePayload =
        input.kind === 'buttons'
          ? {
              kind: 'buttons',
              body: input.bodyText,
              header: input.headerText,
              footer: input.footerText,
              buttons: input.buttons,
            }
          : {
              kind: 'list',
              body: input.bodyText,
              header: input.headerText,
              footer: input.footerText,
              button_label: input.buttonLabel,
              sections: input.sections,
            }

      return {
        row: {
          content_type: 'interactive',
          content_text: input.bodyText,
          interactive_payload: interactivePayload,
          message_id: waMessageId,
          status: 'sent',
        },
        lastMessageText: input.bodyText,
      }
    },
  )
}
