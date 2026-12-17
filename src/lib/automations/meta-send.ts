import { sendTextMessage, sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive'
import {
  engineSendInteractiveButtons,
  engineSendInteractiveList,
} from '@/lib/flows/meta-send'
import {
  persistBotMessage,
  resolveEngineRecipient,
  sendWithPhoneVariants,
} from '@/lib/whatsapp/send-message-common'
import { loadTemplateRow } from '@/lib/whatsapp/template-row'
import { supabaseAdmin } from '@/lib/supabase/admin'

// ------------------------------------------------------------
// Automation-side Meta sender. Uses the service-role client (the engine has
// no cookies) and the ids the engine already has on hand.
// ------------------------------------------------------------

interface SendTextArgs {
  /** Account-level tenancy key. Drives contact + whatsapp_config
   *  lookups so an automation authored by user A still sends through
   *  the WhatsApp number user B saved on the same account. */
  accountId: string
  /** Original author of the automation/flow — used for INSERT audit
   *  columns (messages.sender_id-ish) and for resolving the agent's
   *  identity in logs. Not consulted for tenancy. */
  userId: string | null
  conversationId: string
  contactId: string
  text: string
}

interface SendTemplateArgs {
  accountId: string
  userId: string | null
  conversationId: string
  contactId: string
  templateName: string
  language?: string
  params?: string[]
}

export async function engineSendText(args: SendTextArgs): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'text' })
}

export async function engineSendTemplate(
  args: SendTemplateArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'template' })
}

interface SendInteractiveArgs {
  accountId: string
  userId: string | null
  conversationId: string
  contactId: string
  payload: InteractiveMessagePayload
}

/**
 * Send an interactive (reply-buttons or list) message from the
 * automation engine.
 *
 * Delegates to the Flows interactive senders
 * (`engineSendInteractiveButtons` / `engineSendInteractiveList`), which
 * already own the account-scoped lookup, phone-variant retry, and the
 * `messages` insert with `interactive_payload` + `sender_type='bot'`.
 * Both engines want identical behaviour here, so there's one
 * implementation rather than a second hand-rolled copy that could drift.
 */
export async function engineSendInteractive(
  args: SendInteractiveArgs,
): Promise<{ whatsapp_message_id: string }> {
  const { payload, accountId, userId, conversationId, contactId } = args
  const common = { accountId, userId, conversationId, contactId }
  if (payload.kind === 'buttons') {
    return engineSendInteractiveButtons({
      ...common,
      bodyText: payload.body,
      headerText: payload.header,
      footerText: payload.footer,
      buttons: payload.buttons,
    })
  }
  return engineSendInteractiveList({
    ...common,
    bodyText: payload.body,
    buttonLabel: payload.button_label,
    headerText: payload.header,
    footerText: payload.footer,
    sections: payload.sections,
  })
}

type SendInput =
  | (SendTextArgs & { kind: 'text' })
  | (SendTemplateArgs & { kind: 'template' })

async function sendViaMeta(input: SendInput): Promise<{ whatsapp_message_id: string }> {
  const db = supabaseAdmin()
  const { phone, line } = await resolveEngineRecipient(db, input)
  const template =
    input.kind === 'template'
      ? await loadTemplateRow(db, input.accountId, input.templateName, input.language)
      : null

  const whatsapp_message_id = await sendWithPhoneVariants(
    phone,
    (to) =>
      input.kind === 'template'
        ? sendTemplateMessage({
            ...line,
            to,
            templateName: input.templateName,
            language: input.language,
            template: template ?? undefined,
            params: input.params,
          })
        : sendTextMessage({ ...line, to, text: input.text }),
    { db, id: input.contactId, accountId: input.accountId },
  )

  // sender_type='bot' distinguishes automation sends from manual agent sends.
  if (input.kind === 'template') {
    await persistBotMessage(
      db,
      input,
      whatsapp_message_id,
      { content_type: 'template', content_text: null, template_name: input.templateName },
      `[template:${input.templateName}]`,
    )
  } else {
    await persistBotMessage(
      db,
      input,
      whatsapp_message_id,
      { content_type: 'text', content_text: input.text },
      input.text,
    )
  }
  return { whatsapp_message_id }
}
