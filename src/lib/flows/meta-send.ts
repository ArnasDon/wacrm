import {
  sendInteractiveButtons,
  sendInteractiveList,
  sendMediaMessage,
  sendTextMessage,
  type InteractiveButton,
  type InteractiveListSection,
  type MediaKind,
} from '@/lib/whatsapp/meta-api'
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive'
import {
  persistBotMessage,
  resolveEngineRecipient,
  sendWithPhoneVariants,
} from '@/lib/whatsapp/send-message-common'
import { supabaseAdmin } from '@/lib/supabase/admin'

// ------------------------------------------------------------
// Flows-side Meta sender: text, media and interactive messages.
// ------------------------------------------------------------

interface SendTextEngineArgs {
  /** Account-level tenancy key. Drives contact + whatsapp_config
   *  lookups so a flow authored by user A still sends through the
   *  WhatsApp number user B saved on the same account. */
  accountId: string
  /** Original author of the flow — used for INSERT audit columns
   *  and for resolving the agent's identity in logs. Not consulted
   *  for tenancy. */
  userId: string | null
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
  const { phone, line } = await resolveEngineRecipient(db, args)
  const whatsapp_message_id = await sendWithPhoneVariants(
    phone,
    (to) => sendTextMessage({ ...line, to, text: args.text }),
    { db, id: args.contactId, accountId: args.accountId },
  )
  await persistBotMessage(
    db,
    args,
    whatsapp_message_id,
    { content_type: 'text', content_text: args.text, ai_generated: args.aiGenerated ?? false },
    args.text,
  )
  return { whatsapp_message_id }
}

interface SendMediaEngineArgs {
  accountId: string
  userId: string | null
  conversationId: string
  contactId: string
  kind: MediaKind
  /** Public URL Meta fetches at send time. */
  link: string
  caption?: string
  /** Document-only; ignored by Meta for image/video. */
  filename?: string
}

/**
 * Send an image / video / document from the Flows engine.
 *
 * Used by the runner's `send_media` node. Auto-advances after the
 * send lands (same suspend semantics as send_message). It persists the outgoing message with `content_type` matching
 * the media kind so the inbox renders the right preview.
 */
export async function engineSendMedia(
  args: SendMediaEngineArgs,
): Promise<{ whatsapp_message_id: string }> {
  const db = supabaseAdmin()
  const { phone, line } = await resolveEngineRecipient(db, args)
  const { kind, link, caption, filename } = args
  const whatsapp_message_id = await sendWithPhoneVariants(
    phone,
    (to) => sendMediaMessage({ ...line, to, kind, link, caption, filename }),
    { db, id: args.contactId, accountId: args.accountId },
  )
  // The caption goes in content_text so the chat list shows something useful.
  await persistBotMessage(
    db,
    args,
    whatsapp_message_id,
    { content_type: kind, content_text: caption ?? null },
    caption?.trim() || `[${kind}]`,
  )
  return { whatsapp_message_id }
}

interface SendInteractiveButtonsEngineArgs {
  accountId: string
  userId: string | null
  conversationId: string
  contactId: string
  bodyText: string
  buttons: InteractiveButton[]
  headerText?: string
  footerText?: string
}

interface SendInteractiveListEngineArgs {
  accountId: string
  userId: string | null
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
  const db = supabaseAdmin()
  const { phone, line } = await resolveEngineRecipient(db, input)
  const whatsapp_message_id = await sendWithPhoneVariants(
    phone,
    (to) =>
      input.kind === 'buttons'
        ? sendInteractiveButtons({
            ...line,
            to,
            bodyText: input.bodyText,
            buttons: input.buttons,
            headerText: input.headerText,
            footerText: input.footerText,
          })
        : sendInteractiveList({
            ...line,
            to,
            bodyText: input.bodyText,
            buttonLabel: input.buttonLabel,
            sections: input.sections,
            headerText: input.headerText,
            footerText: input.footerText,
          }),
    { db, id: input.contactId, accountId: input.accountId },
  )

  // `interactive_reply_id` stays empty: it is for the customer's tap. The
  // payload is stored so the inbox can draw the buttons or rows again.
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

  await persistBotMessage(
    db,
    input,
    whatsapp_message_id,
    {
      content_type: 'interactive',
      content_text: input.bodyText,
      interactive_payload: interactivePayload,
    },
    input.bodyText,
  )
  return { whatsapp_message_id }
}
