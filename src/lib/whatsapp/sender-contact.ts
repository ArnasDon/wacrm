import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe'
import { log } from '@/lib/observability/log'
import { normalizePhone, phonesMatch } from './phone-utils'
import type { WhatsAppContact, WhatsAppMessage } from './webhook-processing'

// ============================================================
// Which contact a WhatsApp customer is.
//
// Meta names them by phone, by a user id of their own for each business, or
// by both. The id decides first and the number after it. A message with both
// is what tells that they are the same person, so the id is then saved on the
// contact that has the number, and later messages without one find it.
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ContactRow = any

export interface ContactOutcome {
  contact: ContactRow
  /** True when this call created the row; drives new_contact_created
   *  automation dispatch in processMessage. */
  wasCreated: boolean
}

export interface Sender {
  /** Digits only; '' when Meta withheld the number. */
  phone: string
  /** Meta's business-scoped id, when the payload has one. */
  userId: string | null
  /**
   * Contact id for a sender known by something other than a phone. Being
   * derived from that identity, the primary key keeps repeated and
   * simultaneous deliveries on one contact, and finds the contacts created
   * before `wa_user_id` existed (migration 086).
   */
  contactId: string | null
  /** Profile name, or ''. */
  name: string
  /** Labels we put on the contact while its profile has no name. */
  fallbackNames: string[]
}

export function resolveSender(
  accountId: string,
  message: WhatsAppMessage,
  contact: WhatsAppContact | undefined,
): Sender {
  // `message.from` is authoritative; the paired contact's `wa_id` is the
  // same number and covers a payload that omits `from`.
  const phone =
    normalizePhone(message.from ?? '') || normalizePhone(contact?.wa_id ?? '')
  // With another number, `contact` is a positional guess: its id is someone else's.
  const sameContact = normalizePhone(contact?.wa_id ?? '') === phone
  const userId =
    message.from_user_id?.trim() || (sameContact && contact?.user_id?.trim()) || null
  const username = contact?.profile?.username?.trim().replace(/^@/, '')
  // The message's own id as a last resort: one chat per message, never two
  // strangers in the same one.
  const key = phone || userId ? null : `message:${message.id}`

  return {
    phone,
    userId,
    contactId: userId ? userContactId(accountId, userId) : key && derivedContactId(accountId, key),
    name: contact?.profile?.name?.trim() ?? '',
    fallbackNames: [username && `@${username}`, userId, 'WhatsApp'].filter(
      (label): label is string => !!label,
    ),
  }
}

/** A sender known only by their WhatsApp user id. */
export function senderOfUserId(accountId: string, userId: string, name?: string | null): Sender {
  return {
    phone: '',
    userId,
    contactId: userContactId(accountId, userId),
    name: name?.trim() ?? '',
    fallbackNames: [userId],
  }
}

const userContactId = (accountId: string, userId: string) =>
  derivedContactId(accountId, `user:${userId}`)

/** Stable UUID (version 8, RFC 9562) for an identity within an account. */
function derivedContactId(accountId: string, key: string): string {
  const bytes = createHash('sha256')
    .update(`${accountId}:${key}`)
    .digest()
    .subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x80
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  return bytes
    .toString('hex')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

async function findBy(
  db: SupabaseClient,
  accountId: string,
  column: 'id' | 'wa_user_id',
  value: string | null,
): Promise<ContactRow | null> {
  if (!value) return null
  const { data, error } = await db
    .from('contacts')
    .select('*')
    .eq('account_id', accountId)
    .eq(column, value)
    .maybeSingle()
  // Guessing here would open a second chat for someone who already has one.
  if (error) throw error
  return data
}

async function findSenderContact(
  db: SupabaseClient,
  accountId: string,
  sender: Sender,
): Promise<ContactRow | null> {
  const known =
    (await findBy(db, accountId, 'wa_user_id', sender.userId)) ??
    (await findBy(db, accountId, 'id', sender.contactId))
  if (!sender.phone) return known

  const saved = normalizePhone(known?.phone ?? '')
  if (saved && phonesMatch(saved, sender.phone)) return known

  // The shared helper pre-filters in SQL by the last-8-digit suffix (so we
  // don't pull every contact on every inbound message) then applies the
  // strict `phonesMatch` in JS on the small candidate set. The same helper
  // backs the manual contact form and CSV import, so all paths agree on what
  // "same number" means (issue #212).
  const byPhone = await findExistingContact(db, accountId, sender.phone)
  // Writing from another number than the one saved makes it another
  // contact, as always: answering the saved one could reach someone else.
  return byPhone ?? (saved ? null : known)
}

/** False while the contact only carries its number or a label of ours. */
function hasOwnName(contact: ContactRow, sender: Sender): boolean {
  const name = (contact.name ?? '').trim()
  if (!name || sender.fallbackNames.includes(name)) return false
  // Usernames change, so an old `@handle` of ours may not be in the list.
  if (contact.id === sender.contactId && /^@\S+$/.test(name)) return false
  const looksLikePhone = /^[\d\s()+.-]+$/.test(name)
  return !(looksLikePhone && phonesMatch(name, contact.phone ?? ''))
}

/**
 * Saves the sender's id on their contact. If another contact had it, the two
 * are the same person: they stay apart, because merging them would lose the
 * calls and tasks of one, and the other points to this one from now on.
 */
async function linkUserId(
  db: SupabaseClient,
  accountId: string,
  contact: ContactRow,
  userId: string,
  alias: string | null,
): Promise<void> {
  const { data: others, error } = await db.rpc('link_whatsapp_user', {
    p_account: accountId,
    p_contact: contact.id,
    p_wa_user_id: userId,
    p_alias: alias,
  })
  if (error) {
    // The message matters more. The next one tries again.
    log.error('contact.user_id_not_saved', { contactId: contact.id, error })
    return
  }
  contact.wa_user_id = userId
  contact.continues_in_contact_id = null
  for (const other of (others ?? []) as string[]) {
    log.warn('contact.same_person', { contactId: other, continuesIn: contact.id })
  }
}

export async function findOrCreateContact(
  db: SupabaseClient,
  accountId: string,
  authorUserId: string | null,
  sender: Sender,
): Promise<ContactOutcome> {
  const existingContact = await findSenderContact(db, accountId, sender)

  if (existingContact) {
    // Only fill what is missing: a name the team wrote or imported wins
    // over the WhatsApp profile, and so does a number already saved.
    const patch: {
      name?: string
      phone?: string
      wa_user_id?: string
      continues_in_contact_id?: null
    } = {}
    if (sender.name && !hasOwnName(existingContact, sender)) {
      patch.name = sender.name
    }
    if (sender.phone && !normalizePhone(existingContact.phone ?? '')) {
      patch.phone = sender.phone
    }
    if (!sender.phone && sender.userId && !existingContact.wa_user_id) {
      patch.wa_user_id = sender.userId
      patch.continues_in_contact_id = null
    }
    if (Object.keys(patch).length > 0) {
      const { error } = await db
        .from('contacts')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', existingContact.id)
      if (!error) {
        Object.assign(existingContact, patch)
      } else if (isUniqueViolation(error)) {
        // Meanwhile another message gave that number or id to another contact.
        const winner = await findSenderContact(db, accountId, sender)
        if (winner && winner.id !== existingContact.id) return { contact: winner, wasCreated: false }
        log.error('contact.not_completed', { error })
      } else {
        log.error('contact.not_completed', { error })
      }
    }
    if (sender.phone && sender.userId && existingContact.wa_user_id !== sender.userId) {
      await linkUserId(db, accountId, existingContact, sender.userId, sender.contactId)
    }
    return { contact: existingContact, wasCreated: false }
  }

  // Create new contact. account_id is the tenancy column;
  // user_id is the audit author (no inbound message has a single "user who
  // created it" — we attribute to the WhatsApp config owner).
  const { data: newContact, error: createError } = await db
    .from('contacts')
    .insert({
      ...(sender.contactId ? { id: sender.contactId } : {}),
      account_id: accountId,
      user_id: authorUserId,
      // '' without a number: the column is NOT NULL, and the unique index
      // leaves empty values out.
      phone: sender.phone,
      // With a number, the id may still belong to another contact of theirs.
      ...(sender.phone ? {} : { wa_user_id: sender.userId }),
      name: sender.name || sender.phone || sender.fallbackNames[0],
    })
    .select()
    .single()

  if (createError) {
    // Lost a race: a concurrent inbound delivery (or another path)
    // created this contact between our lookup and insert, and a unique
    // index (migrations 022 and 086) or the primary key rejected the
    // duplicate. Re-resolve the existing row instead of dropping the message.
    if (isUniqueViolation(createError)) {
      const raced = await findSenderContact(db, accountId, sender)
      if (raced) return { contact: raced, wasCreated: false }
      // The derived id is taken by a contact that isn't this sender's.
      if (sender.contactId) {
        return findOrCreateContact(db, accountId, authorUserId, {
          ...sender,
          contactId: null,
        })
      }
    }
    throw createError
  }

  if (sender.phone && sender.userId) {
    await linkUserId(db, accountId, newContact, sender.userId, sender.contactId)
  }
  return { contact: newContact, wasCreated: true }
}

/**
 * Meta replaces a customer's id when they change their number, and says which
 * one it replaces. Their contact keeps the chat under the new one.
 */
export async function changeSenderUserId(
  db: SupabaseClient,
  accountId: string,
  change: { user_id?: string; previous_user_id?: string },
): Promise<void> {
  const previous = change.previous_user_id?.trim()
  const next = change.user_id?.trim()
  if (!previous || !next || previous === next) return
  const contact =
    (await findBy(db, accountId, 'wa_user_id', previous)) ??
    (await findBy(db, accountId, 'id', userContactId(accountId, previous)))
  if (!contact || contact.wa_user_id === next) return
  await linkUserId(db, accountId, contact, next, userContactId(accountId, next))
}
