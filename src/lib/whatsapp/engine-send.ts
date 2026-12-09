import type { SupabaseClient } from '@supabase/supabase-js';
import {
  phoneVariants,
  isRecipientNotAllowedError,
} from '@/lib/whatsapp/phone-utils';
import {
  resolveContactSendTarget,
  type WaSendTarget,
} from '@/lib/whatsapp/wa-identity';
import { assertConversationInAccount } from '@/lib/whatsapp/conversation-scope';
import { getT } from '@/lib/i18n/translate';

const t = getT('LibErrors');

// Send plumbing shared by the Flows and automation engines.

export interface EngineContact {
  id: string;
  phone: string | null;
  wa_user_id: string | null;
}

export interface EngineRecipient {
  contact: EngineContact;
  sendTarget: WaSendTarget;
}

/**
 * Account-scoped contact + conversation check, then the delivery target.
 */
export async function resolveEngineRecipient(
  db: SupabaseClient,
  args: { accountId: string; conversationId: string; contactId: string }
): Promise<EngineRecipient> {
  // Service-role client bypasses RLS: scope by account_id (migration 017)
  // so nobody can send to another tenant's contact.
  const { data: contact, error: contactErr } = await db
    .from('contacts')
    .select('id, phone, wa_user_id')
    .eq('id', args.contactId)
    .eq('account_id', args.accountId)
    .maybeSingle();
  if (contactErr || !contact) {
    throw new Error(t('send.contactNotFound'));
  }

  // Same for the conversation (GHSA-m4fx-g6pr-hrw8).
  await assertConversationInAccount(db, args.conversationId, args.accountId);

  // Phone number, or the business-scoped user ID if Meta gave none (#519).
  const sendTarget = resolveContactSendTarget(contact);
  if (!sendTarget) {
    throw new Error(
      t('send.noWhatsAppAddress', { phone: contact.phone || t('send.none') })
    );
  }
  return { contact, sendTarget };
}

/**
 * Try each phone variant until one lands; saves the variant that worked.
 */
export async function sendWithPhoneVariants(
  db: SupabaseClient,
  { contact, sendTarget }: EngineRecipient,
  attempt: (phone: string) => Promise<string>
): Promise<string> {
  const sanitized = sendTarget.target;

  // Sandbox and trunk-0 numbers need variant retries; a BSUID has one form.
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
    await db
      .from('contacts')
      .update({ phone: workingPhone })
      .eq('id', contact.id);
  }

  return waMessageId;
}

/**
 * Insert the bot's `messages` row and update the conversation preview.
 */
export async function persistBotMessage(
  db: SupabaseClient,
  args: {
    accountId: string;
    conversationId: string;
    row: Record<string, unknown>;
    lastMessageText: string;
  }
): Promise<void> {
  const { error: msgErr } = await db.from('messages').insert({
    conversation_id: args.conversationId,
    sender_type: 'bot',
    ...args.row,
  });
  if (msgErr) {
    // Meta already has the message; the engine logs this error.
    throw new Error(t('send.dbInsertFailed', { message: msgErr.message }));
  }

  await db
    .from('conversations')
    .update({
      last_message_text: args.lastMessageText,
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', args.conversationId)
    .eq('account_id', args.accountId);
}
