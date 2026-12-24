import { getWhatsappConfig } from '@/lib/db/repositories/whatsapp.repo';
import { sendTextMessage, sendTemplateMessage } from '@/lib/whatsapp/meta-api';
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive';
import {
  engineSendInteractiveButtons,
  engineSendInteractiveList,
} from '@/lib/flows/meta-send';
import { decrypt } from '@/lib/whatsapp/encryption';
import {
  persistBotMessage,
  resolveEngineRecipient,
  sendWithPhoneVariants,
} from '@/lib/whatsapp/engine-send';
import {
  resolveAccountTemplateRow,
  templateContentText,
  templateHeaderMediaUrl,
} from '@/lib/whatsapp/template-body';
import { getT } from '@/lib/i18n/translate';

const t = getT('LibErrors');

interface SendTextArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  text: string;
}

interface SendTemplateArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  templateName: string;
  language?: string;
  params?: string[];
}

export async function engineSendText(
  args: SendTextArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'text' });
}

export async function engineSendTemplate(
  args: SendTemplateArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'template' });
}

interface SendInteractiveArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  payload: InteractiveMessagePayload;
}

export async function engineSendInteractive(
  args: SendInteractiveArgs,
): Promise<{ whatsapp_message_id: string }> {
  const { payload, accountId, userId, conversationId, contactId } = args;
  const common = { accountId, userId, conversationId, contactId };
  if (payload.kind === 'buttons') {
    return engineSendInteractiveButtons({
      ...common,
      bodyText: payload.body,
      headerText: payload.header,
      footerText: payload.footer,
      buttons: payload.buttons,
    });
  }
  return engineSendInteractiveList({
    ...common,
    bodyText: payload.body,
    buttonLabel: payload.button_label,
    headerText: payload.header,
    footerText: payload.footer,
    sections: payload.sections,
  });
}

type SendInput =
  | (SendTextArgs & { kind: 'text' })
  | (SendTemplateArgs & { kind: 'template' });

async function sendViaMeta(input: SendInput): Promise<{ whatsapp_message_id: string }> {
  const recipient = await resolveEngineRecipient(input);

  const config = await getWhatsappConfig(input.accountId);
  if (!config) {
    throw new Error(t('send.notConfigured'));
  }

  const accessToken = decrypt(config.access_token);

  const templateRow =
    input.kind === 'template'
      ? (
          await resolveAccountTemplateRow(
            input.accountId,
            input.templateName,
            input.language,
          )
        ).row
      : null;

  const attempt = async (phone: string): Promise<string> => {
    if (input.kind === 'template') {
      const r = await sendTemplateMessage({
        phoneNumberId: config.phone_number_id,
        accessToken,
        to: phone,
        accountId: input.accountId,
        templateName: input.templateName,
        language: input.language,
        template: templateRow ?? undefined,
        params: input.params,
      });
      return r.messageId;
    }
    const r = await sendTextMessage({
      phoneNumberId: config.phone_number_id,
      accessToken,
      to: phone,
      text: input.text,
    });
    return r.messageId;
  };

  const waMessageId = await sendWithPhoneVariants(recipient, attempt);

  const content_type = input.kind === 'template' ? 'template' : 'text';
  const content_text =
    input.kind === 'text'
      ? input.text
      : templateContentText(templateRow, input.params ?? []);
  const template_name = input.kind === 'template' ? input.templateName : null;

  await persistBotMessage({
    accountId: input.accountId,
    conversationId: input.conversationId,
    row: {
      content_type,
      content_text,
      media_url: templateHeaderMediaUrl(templateRow),
      template_name,
      message_id: waMessageId,
      status: 'sent',
    },
    lastMessageText:
      input.kind === 'template'
        ? (content_text ?? `[template:${input.templateName}]`)
        : input.text,
  });

  return { whatsapp_message_id: waMessageId };
}
