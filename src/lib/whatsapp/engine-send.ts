import { getContactById, updateContact } from '@/lib/db/repositories/contact.repo';
import {
  createOutboundMessage,
  getConversationById,
} from '@/lib/db/repositories/inbox.repo';
import {
  phoneVariants,
  isRecipientNotAllowedError,
} from '@/lib/whatsapp/phone-utils';
import {
  resolveContactSendTarget,
  type WaSendTarget,
} from '@/lib/whatsapp/wa-identity';
import { getT } from '@/lib/i18n/translate';

const t = getT('LibErrors');

export interface EngineContact {
  id: string;
  phone: string | null;
  wa_user_id: string | null;
}

export interface EngineRecipient {
  accountId: string;
  contact: EngineContact;
  sendTarget: WaSendTarget;
}

export async function resolveEngineRecipient(args: {
  accountId: string;
  conversationId: string;
  contactId: string;
}): Promise<EngineRecipient> {
  const contact = await getContactById(args.accountId, args.contactId);
  if (!contact) {
    throw new Error(t('send.contactNotFound'));
  }

  const conversation = await getConversationById(args.accountId, args.conversationId);
  if (!conversation) {
    throw new Error(t('send.conversationNotFound'));
  }

  const sendTarget = resolveContactSendTarget(contact);
  if (!sendTarget) {
    throw new Error(
      t('send.noWhatsAppAddress', { phone: contact.phone || t('send.none') }),
    );
  }
  return {
    accountId: args.accountId,
    contact: {
      id: contact.id,
      phone: contact.phone,
      wa_user_id: contact.wa_user_id,
    },
    sendTarget,
  };
}

export async function sendWithPhoneVariants(
  { accountId, contact, sendTarget }: EngineRecipient,
  attempt: (phone: string) => Promise<string>,
): Promise<string> {
  const sanitized = sendTarget.target;
  const variants = sendTarget.isPhone ? phoneVariants(sanitized) : [sanitized];
  let workingPhone = sanitized;
  let waMessageId = '';
  let lastError: unknown = null;

  for (const v of variants) {
    try {
      waMessageId = await attempt(v);
      workingPhone = v;
      lastError = null;
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!isRecipientNotAllowedError(msg)) throw err;
      lastError = err;
    }
  }
  if (lastError) throw lastError;

  if (sendTarget.isPhone && workingPhone !== sanitized) {
    await updateContact(accountId, contact.id, { phone: workingPhone });
  }

  return waMessageId;
}

export async function persistBotMessage(args: {
  accountId: string;
  conversationId: string;
  row: {
    content_type: 'text' | 'template' | 'interactive' | 'image' | 'video' | 'document' | 'audio';
    content_text?: string | null;
    media_url?: string | null;
    template_name?: string | null;
    interactive_payload?: Record<string, unknown> | null;
    message_id?: string | null;
    status?: 'sending' | 'sent' | 'delivered' | 'read' | 'failed';
    ai_generated?: boolean;
  };
  lastMessageText: string;
}): Promise<void> {
  await createOutboundMessage(args.accountId, {
    conversationId: args.conversationId,
    senderType: 'bot',
    contentType: args.row.content_type,
    contentText: args.row.content_text ?? null,
    lastMessagePreview: args.lastMessageText,
    mediaUrl: args.row.media_url ?? null,
    templateName: args.row.template_name ?? null,
    interactivePayload: args.row.interactive_payload ?? null,
    messageId: args.row.message_id ?? null,
    status: args.row.status ?? 'sent',
    aiGenerated: args.row.ai_generated ?? false,
  });
}
