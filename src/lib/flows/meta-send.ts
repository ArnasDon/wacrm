import { getWhatsappConfig } from '@/lib/db/repositories/whatsapp.repo';
import {
  sendInteractiveButtons,
  sendInteractiveList,
  sendMediaMessage,
  sendTextMessage,
  type InteractiveButton,
  type InteractiveListSection,
  type MediaKind,
  type MetaSendResult,
} from '@/lib/whatsapp/meta-api';
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive';
import { decrypt } from '@/lib/whatsapp/encryption';
import {
  persistBotMessage,
  resolveEngineRecipient,
  sendWithPhoneVariants,
} from '@/lib/whatsapp/engine-send';
import { getT } from '@/lib/i18n/translate';

const t = getT('LibErrors');

export async function loadAccountMetaCredentials(
  accountId: string,
): Promise<{ phoneNumberId: string; accessToken: string }> {
  const config = await getWhatsappConfig(accountId);
  if (!config) {
    throw new Error(t('send.notConfigured'));
  }
  return {
    phoneNumberId: config.phone_number_id,
    accessToken: decrypt(config.access_token),
  };
}

interface EngineSendTargetArgs {
  accountId: string;
  conversationId: string;
  contactId: string;
}

async function engineSendBase(
  args: EngineSendTargetArgs,
  send: (
    creds: { phoneNumberId: string; accessToken: string },
    phone: string,
  ) => Promise<MetaSendResult>,
  message: (waMessageId: string) => {
    row: Parameters<typeof persistBotMessage>[0]['row'];
    lastMessageText: string;
  },
): Promise<{ whatsapp_message_id: string }> {
  const recipient = await resolveEngineRecipient(args);
  const creds = await loadAccountMetaCredentials(args.accountId);
  const waMessageId = await sendWithPhoneVariants(recipient, async (phone) => {
    const r = await send(creds, phone);
    return r.messageId;
  });

  await persistBotMessage({
    accountId: args.accountId,
    conversationId: args.conversationId,
    ...message(waMessageId),
  });

  return { whatsapp_message_id: waMessageId };
}

interface SendTextEngineArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  text: string;
  aiGenerated?: boolean;
}

export async function engineSendText(
  args: SendTextEngineArgs,
): Promise<{ whatsapp_message_id: string }> {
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
  );
}

interface SendMediaEngineArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  kind: MediaKind;
  link: string;
  caption?: string;
  filename?: string;
}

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
      const preview = args.caption?.trim() || `[${args.kind}]`;
      return {
        row: {
          content_type: args.kind,
          content_text: args.caption ?? null,
          message_id: waMessageId,
          status: 'sent',
        },
        lastMessageText: preview,
      };
    },
  );
}

interface SendInteractiveButtonsEngineArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  bodyText: string;
  buttons: InteractiveButton[];
  headerText?: string;
  footerText?: string;
}

interface SendInteractiveListEngineArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  bodyText: string;
  buttonLabel: string;
  sections: InteractiveListSection[];
  headerText?: string;
  footerText?: string;
}

export async function engineSendInteractiveButtons(
  args: SendInteractiveButtonsEngineArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendInteractiveViaMeta({ ...args, kind: 'buttons' });
}

export async function engineSendInteractiveList(
  args: SendInteractiveListEngineArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendInteractiveViaMeta({ ...args, kind: 'list' });
}

type SendInput =
  | (SendInteractiveButtonsEngineArgs & { kind: 'buttons' })
  | (SendInteractiveListEngineArgs & { kind: 'list' });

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
        });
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
      });
    },
    (waMessageId) => {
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
            };

      return {
        row: {
          content_type: 'interactive',
          content_text: input.bodyText,
          interactive_payload: interactivePayload as unknown as Record<string, unknown>,
          message_id: waMessageId,
          status: 'sent',
        },
        lastMessageText: input.bodyText,
      };
    },
  );
}
