// ============================================================
// The three steps every WhatsApp send shares: who receives it and from
// which line, the call to Meta, and the stored copy.
//
// The inbox and the API (`send-message.ts`), both engines (`meta-send.ts`)
// and campaigns (`broadcast-core.ts`) differ in what happens around them,
// not in these.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import { assertConversationInScope } from '@/lib/automations/conversation-scope';
import { enqueue, registerHandler } from '@/lib/jobs';
import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { decrypt } from '@/lib/whatsapp/encryption';
import { MetaApiError } from '@/lib/whatsapp/meta-api-request';
import { isRecipientNotAllowedError, phoneVariants } from '@/lib/whatsapp/phone-utils';
import { isWhatsAppUserId, sendTarget } from '@/lib/whatsapp/recipient';

export interface SendLine {
  phoneNumberId: string;
  accessToken: string;
}

export interface EngineTarget {
  accountId: string;
  conversationId: string;
  contactId: string;
}

export interface EngineRecipient extends EngineTarget {
  /** The number, or the WhatsApp user id of someone who hides it. */
  phone: string;
  line: SendLine;
}

/**
 * Contact, conversation and line of a send an engine makes. The engines use
 * the service role, so the account is checked here and nowhere else.
 */
export async function resolveEngineRecipient(
  db: SupabaseClient,
  target: EngineTarget
): Promise<EngineRecipient> {
  const { data: contact, error: contactErr } = await db
    .from('contacts')
    .select('id, phone, wa_user_id, wa_phone')
    .eq('id', target.contactId)
    .eq('account_id', target.accountId)
    .maybeSingle();
  if (contactErr || !contact) {
    throw new Error('contact not found for this account');
  }
  await assertConversationInScope(db, target);

  const phone = sendTarget(contact);
  if (!phone) throw new Error('contact has no valid phone or WhatsApp user id');

  const { data: config, error: configErr } = await db
    .from('whatsapp_config')
    .select('phone_number_id, access_token')
    .eq('account_id', target.accountId)
    .single();
  if (configErr || !config) {
    throw new Error('WhatsApp not configured for this account');
  }
  return {
    accountId: target.accountId,
    conversationId: target.conversationId,
    contactId: target.contactId,
    phone,
    line: {
      phoneNumberId: config.phone_number_id,
      accessToken: decrypt(config.access_token),
    },
  };
}

/**
 * Calls Meta, trying the other ways of writing the number only when Meta
 * says this one is not a recipient it knows. With `contact`, the form that
 * worked is saved for next time. A WhatsApp user id has only one form.
 */
export async function sendWithPhoneVariants(
  phone: string,
  attempt: (phone: string) => Promise<{ messageId: string }>,
  contact?: { db: SupabaseClient; id: string; accountId: string }
): Promise<string> {
  let lastError: unknown = new Error('No phone number to send to');
  for (const variant of isWhatsAppUserId(phone) ? [phone] : phoneVariants(phone)) {
    try {
      const { messageId } = await attempt(variant);
      if (contact && variant !== phone) {
        const { error } = await contact.db
          .from('contacts')
          .update({ phone: variant })
          .eq('id', contact.id)
          .eq('account_id', contact.accountId);
        if (error) log.warn('contact.phone_not_corrected', { contactId: contact.id, error });
      }
      return messageId;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (!isRecipientNotAllowedError(message)) break;
    }
  }
  throw lastError;
}

/**
 * - `rejected`  Meta answered no.
 * - `not_sent`  the request never reached Meta: it can be repeated.
 * - `unknown`   Meta may have accepted it: repeating could duplicate it.
 */
export type SendFailureKind = 'rejected' | 'not_sent' | 'unknown';

const NEVER_LEFT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);

export function sendFailureKind(error: unknown): SendFailureKind {
  if ((error as { outcomeUnknown?: boolean } | null)?.outcomeUnknown === true) return 'unknown';
  if (error instanceof MetaApiError) return 'rejected';
  const cause = (error as { cause?: { code?: string } } | null)?.cause;
  if (cause?.code && NEVER_LEFT.has(cause.code)) return 'not_sent';
  // `fetch` reports a connection that broke halfway as a TypeError with a cause.
  if (error instanceof TypeError && (cause || error.message === 'Failed to fetch')) return 'unknown';
  // Anything else was thrown while preparing the request.
  return 'rejected';
}

/** A row of `messages` about to be stored. `id` is chosen by the caller. */
export type StoredMessage = { id: string; conversation_id: string } & Record<string, unknown>;

const SAVE_JOB = 'message.save';

/** Repeating it is harmless: the id is the same, so the second one finds it. */
async function insertMessage(row: StoredMessage) {
  const { error } = await supabaseAdmin().from('messages').insert(row);
  if (error && error.code !== '23505') throw error;
}

registerHandler<StoredMessage>(SAVE_JOB, (row) => insertMessage(row), {
  maxAttempts: 10,
});

/**
 * Stores a message Meta has already accepted. If the table refuses it, the
 * row waits in the queue: the customer has the message, so the send did not
 * fail. Throws only when neither could be written.
 */
export async function storeSentMessage(accountId: string, row: StoredMessage): Promise<void> {
  const stored = { created_at: new Date().toISOString(), ...row };
  try {
    await insertMessage(stored);
  } catch (error) {
    log.error('message.save_postponed', {
      accountId,
      conversationId: row.conversation_id,
      code: (error as { code?: string }).code,
    });
    await enqueue(SAVE_JOB, accountId, stored, {
      dedupeKey: row.id,
      runAt: new Date(Date.now() + 5_000),
    });
  }
}

/** Stores what an engine sent and updates the chat preview. */
export async function persistBotMessage(
  db: SupabaseClient,
  target: EngineTarget,
  whatsappMessageId: string,
  message: { content_type: string; content_text: string | null } & Record<string, unknown>,
  preview: string
): Promise<void> {
  await storeSentMessage(target.accountId, {
    id: crypto.randomUUID(),
    conversation_id: target.conversationId,
    sender_type: 'bot',
    message_id: whatsappMessageId,
    status: 'sent',
    ...message,
  });
  const now = new Date().toISOString();
  const { error } = await db
    .from('conversations')
    .update({ last_message_text: preview, last_message_at: now, updated_at: now })
    .eq('id', target.conversationId)
    .eq('account_id', target.accountId);
  if (error) {
    log.warn('conversation.preview_not_updated', {
      accountId: target.accountId,
      conversationId: target.conversationId,
      code: error.code,
    });
  }
}
