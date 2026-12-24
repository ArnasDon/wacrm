import { AccountConflictError } from '@/lib/db/repositories/account-errors';
import { createContact, findContactByPhone } from '@/lib/db/repositories/contact.repo';
import { findOrCreateConversation } from '@/lib/db/repositories/inbox.repo';
import { resolveAccountAuditUserId } from '@/lib/db/repositories/platform.repo';
import { getWhatsappConfig } from '@/lib/db/repositories/whatsapp.repo';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';
import { SendMessageError } from '@/lib/whatsapp/send-message';

export interface ResolvedConversation {
  conversationId: string;
  contactId: string;
  contactCreated: boolean;
  conversationCreated: boolean;
}

export async function resolveConversationByPhone(
  accountId: string,
  phone: string,
  name?: string | null,
): Promise<ResolvedConversation> {
  const sanitized = parseInternationalPhone(phone);
  if (!sanitized) {
    throw new SendMessageError(
      'bad_request',
      "'to' must be an international phone number with a leading + and country code (e.g. +14155550123)",
      400,
    );
  }

  const config = await getWhatsappConfig(accountId);
  if (!config) {
    throw new SendMessageError(
      'whatsapp_not_configured',
      'WhatsApp not configured. Please set up your WhatsApp integration first.',
      400,
    );
  }

  const ownerUserId = await resolveAccountAuditUserId(accountId);
  if (!ownerUserId) {
    throw new SendMessageError('db_error', 'Account owner could not be resolved', 500);
  }

  let contactId: string;
  let contactCreated = false;

  const existing = await findContactByPhone(accountId, sanitized);
  if (existing) {
    contactId = existing.id;
  } else {
    try {
      const created = await createContact(accountId, ownerUserId, {
        phone: sanitized,
        name: name || sanitized,
      });
      contactId = created.id;
      contactCreated = true;
    } catch (err) {
      if (err instanceof AccountConflictError) {
        const raced = await findContactByPhone(accountId, sanitized);
        if (raced) {
          contactId = raced.id;
        } else {
          throw new SendMessageError('db_error', 'Failed to create contact', 500);
        }
      } else {
        console.error('[resolve-conversation] contact create error:', err);
        throw new SendMessageError('db_error', 'Failed to create contact', 500);
      }
    }
  }

  const { conversation, created } = await findOrCreateConversation(
    accountId,
    ownerUserId,
    contactId,
  );

  return {
    conversationId: conversation.id,
    contactId,
    contactCreated,
    conversationCreated: created,
  };
}
