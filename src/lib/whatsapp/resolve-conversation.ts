// ============================================================
// Resolve (or create) the conversation for a phone number, or for the
// WhatsApp user id of someone who hides theirs.
//
// The dashboard composer always has a `conversation_id` in hand. The
// public API doesn't — an external automation knows a *phone number*,
// not an internal UUID. This helper bridges that: given an E.164
// phone, it finds-or-creates the contact and its conversation so the
// shared `sendMessageToConversation` core can run unchanged.
//
// It deliberately reuses the exact find-or-create logic the inbound
// webhook uses (the `findExistingContact` dedupe helper, the
// one-conversation-per-(account, contact) convention, the
// account_id-tenancy / user_id-audit split) so a contact created via
// the API is indistinguishable from one created by an inbound message.
//
// Audit user: created rows need a NOT NULL `user_id`. As with the
// webhook (where there's no logged-in human either), we attribute
// them to the WhatsApp config owner — a stable account-level default.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe';
import { sanitizePhoneForMeta, isValidE164, phonesMatch } from '@/lib/whatsapp/phone-utils';
import { isWhatsAppUserId } from '@/lib/whatsapp/recipient';
import { findOrCreateContact, senderOfUserId } from '@/lib/whatsapp/sender-contact';
import { SendMessageError } from '@/lib/whatsapp/send-message';
import { resolveAuditUserId, ContactError } from '@/lib/api/v1/contacts';
import type { Conversation } from '@/types';

export interface ResolvedConversation {
  conversationId: string;
  contactId: string;
  /** True if this call created the contact (vs matched an existing one). */
  contactCreated: boolean;
}

/**
 * Find or create the contact + conversation for `phone` (or a WhatsApp user
 * id) within `accountId`. Throws `SendMessageError` (shared with the send core,
 * so the route maps one error family) on a bad phone, a missing
 * WhatsApp config, or a DB failure.
 */
export async function resolveConversationByPhone(
  db: SupabaseClient,
  accountId: string,
  phone: string,
  name?: string | null
): Promise<ResolvedConversation> {
  const userId = isWhatsAppUserId(phone.trim()) ? phone.trim() : null;
  const sanitized = sanitizePhoneForMeta(phone);
  if (!userId && !isValidE164(sanitized)) {
    throw new SendMessageError(
      'bad_request',
      "'to' must be a valid phone number in E.164 format (e.g. +14155550123) or a WhatsApp user ID",
      400
    );
  }

  // Fail fast (and create nothing) when the account has no WhatsApp
  // connected — the same error the send would raise anyway.
  const { data: config } = await db
    .from('whatsapp_config')
    .select('id')
    .eq('account_id', accountId)
    .maybeSingle();
  if (!config) {
    throw new SendMessageError(
      'whatsapp_not_configured',
      'WhatsApp not configured. Please set up your WhatsApp integration first.',
      400
    );
  }

  // Audit user for created rows = the single account-wide default used
  // by every public-API write (see resolveAuditUserId), so a contact
  // created here is attributed identically to one created via
  // POST /api/v1/contacts. resolveAuditUserId throws ContactError only
  // if the owner can't be resolved — remap it to the send error family
  // the callers already handle.
  let ownerUserId: string;
  try {
    ownerUserId = await resolveAuditUserId(db, accountId);
  } catch (err) {
    if (err instanceof ContactError) {
      throw new SendMessageError('db_error', err.message, err.status);
    }
    throw err;
  }

  // ---- contact -------------------------------------------------
  let contactId: string;
  let contactCreated = false;

  const existing = userId ? null : await findExistingContact(db, accountId, sanitized);
  if (userId) {
    try {
      const sender = senderOfUserId(accountId, userId, name);
      const outcome = await findOrCreateContact(db, accountId, ownerUserId, sender);
      contactId = outcome.contact.id;
      contactCreated = outcome.wasCreated;
    } catch (err) {
      console.error(
        '[resolve-conversation] contact error:',
        (err as { code?: string } | null)?.code
      );
      throw new SendMessageError('db_error', 'Failed to create contact', 500);
    }
  } else if (existing) {
    contactId = existing.id;
    // Un nombre que la persona ya tiene no se pisa; solo se completa el que
    // falta o el que es su propio teléfono (misma regla que el webhook).
    const current = (existing.name ?? '').trim();
    const hasOwnName =
      current !== '' &&
      !(/^[\d\s()+.-]+$/.test(current) && phonesMatch(current, existing.phone ?? ''));
    if (name && !hasOwnName) {
      await db
        .from('contacts')
        .update({ name, updated_at: new Date().toISOString() })
        .eq('id', existing.id);
    }
  } else {
    const { data: created, error: createErr } = await db
      .from('contacts')
      .insert({
        account_id: accountId,
        user_id: ownerUserId,
        phone: sanitized,
        name: name || sanitized,
      })
      .select('id')
      .single();

    if (createErr || !created) {
      // Lost a race against a concurrent inbound/API create — the
      // unique index (migration 022) rejected the duplicate. Re-resolve.
      if (isUniqueViolation(createErr)) {
        const raced = await findExistingContact(db, accountId, sanitized);
        if (raced) {
          contactId = raced.id;
        } else {
          throw new SendMessageError(
            'db_error',
            'Failed to create contact',
            500
          );
        }
      } else {
        console.error(
          '[resolve-conversation] contact create error:',
          createErr?.code
        );
        throw new SendMessageError('db_error', 'Failed to create contact', 500);
      }
    } else {
      contactId = created.id;
      contactCreated = true;
    }
  }

  // ---- conversation -------------------------------------------
  const { conversation } = await findOrCreateConversation(db, {
    accountId,
    contactId,
    userId: ownerUserId,
  });

  return { conversationId: conversation.id, contactId, contactCreated };
}

/**
 * Find or create the one conversation of a contact. Use it wherever a
 * thread may have to be opened, so every path handles the race alike.
 *
 * `db` may be a member's session or the service role; the caller has
 * already checked that the contact belongs to `accountId`. `userId` is the
 * audit author of a new row. Throws `SendMessageError` on a DB failure.
 */
export async function findOrCreateConversation(
  db: SupabaseClient,
  {
    accountId,
    contactId,
    userId,
  }: { accountId: string; contactId: string; userId: string }
): Promise<{ conversation: Conversation; created: boolean }> {
  // Oldest first and one row: `.maybeSingle()` alone errors on two or
  // more. Duplicates older than the unique index (migration 036) resolve to
  // the one it keeps instead of adding another (issue #363).
  const find = async () => {
    const { data, error } = await db
      .from('conversations')
      .select('*')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw failed('resolve', error);
    return data as Conversation | null;
  };

  const existing = await find();
  if (existing) return { conversation: existing, created: false };

  const { data: created, error } = await db
    .from('conversations')
    .insert({ account_id: accountId, user_id: userId, contact_id: contactId })
    .select()
    .single();
  if (created) return { conversation: created as Conversation, created: true };

  // Someone else opened it between our lookup and the insert.
  if (isUniqueViolation(error)) {
    const raced = await find();
    if (raced) return { conversation: raced, created: false };
  }
  throw failed('create', error);
}

function failed(
  action: 'resolve' | 'create',
  error: { code?: string } | null
): SendMessageError {
  // Only the code: `details` can carry the rejected row.
  console.error(
    `[resolve-conversation] could not ${action} conversation:`,
    error?.code
  );
  return new SendMessageError(
    'db_error',
    `Failed to ${action} conversation`,
    500
  );
}
