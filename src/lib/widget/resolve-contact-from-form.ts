import type { SupabaseClient } from '@supabase/supabase-js'
import {
  findExistingContact,
  isExactMatch,
  normalizeKey,
} from '@/lib/contacts/dedupe'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'

export interface ResolveContactFormInput {
  accountId: string
  sessionId: string
  currentContactId: string
  currentConversationId: string
  name: string
  phone: string
  email: string
}

export interface ResolveContactFormResult {
  contactId: string
  conversationId: string
  merged: boolean
  previousContactId: string | null
  displayName: string
  /** Widget must only show messages at/after this time (privacy). */
  widgetVisibleSince: string
  matchReason: 'same_contact' | 'new_phone' | 'phone_merge' | 'email_merge'
}

function namesCompatiblyMatch(a: string, b: string): boolean {
  const na = a.trim().toLowerCase().replace(/\s+/g, ' ')
  const nb = b.trim().toLowerCase().replace(/\s+/g, ' ')
  if (!na || !nb) return false
  if (na === nb) return true
  const partsA = na.split(' ')
  const partsB = nb.split(' ')
  return partsA.some((p) => p.length >= 3 && partsB.includes(p))
}

async function findByEmailSafe(
  db: SupabaseClient,
  accountId: string,
  email: string,
  name: string,
  excludeContactId: string,
): Promise<{ id: string; name: string | null; email: string | null; phone: string; website_visitor_key: string | null } | null> {
  const normalized = email.trim().toLowerCase()
  if (!normalized.includes('@')) return null

  const { data } = await db
    .from('contacts')
    .select('id, name, email, phone, website_visitor_key')
    .eq('account_id', accountId)
    .ilike('email', normalized)
    .neq('id', excludeContactId)
    .limit(5)

  if (!data?.length) return null

  // Email alone is weak — only merge when name is compatible, to avoid
  // joining unrelated people who share an inbox.
  const hit = data.find(
    (row) => row.email?.toLowerCase() === normalized && namesCompatiblyMatch(name, row.name || ''),
  )
  return hit ?? null
}

/**
 * Apply website chat form details onto the CRM contact model.
 *
 * Phone (normalized, with variant tolerance) is the primary identity key.
 * Email may merge only when names are compatible.
 *
 * Conversation messages are moved onto the survivor thread for agents, but
 * the visitor widget is scoped to `widgetVisibleSince` so prior history is
 * not disclosed based on an unverified browser-entered phone/email.
 */
export async function resolveContactFromForm(
  db: SupabaseClient,
  input: ResolveContactFormInput,
): Promise<ResolveContactFormResult> {
  const phoneNorm = normalizePhone(input.phone)
  if (!phoneNorm || phoneNorm.length < 8) {
    throw new Error('Valid phone number is required')
  }

  const { data: sessionMeta } = await db
    .from('website_visitor_sessions')
    .select('created_at')
    .eq('id', input.sessionId)
    .maybeSingle()

  const widgetVisibleSince =
    sessionMeta?.created_at || new Date().toISOString()

  const { data: current } = await db
    .from('contacts')
    .select('id, name, email, phone, website_visitor_key, phone_normalized')
    .eq('id', input.currentContactId)
    .eq('account_id', input.accountId)
    .maybeSingle()

  if (!current) {
    throw new Error('Session contact missing')
  }

  // Already this contact's phone — simple patch.
  if (normalizeKey(current.phone || '') === phoneNorm) {
    const { error } = await db
      .from('contacts')
      .update({
        name: input.name,
        phone: input.phone,
        email: input.email,
      })
      .eq('id', current.id)
      .eq('account_id', input.accountId)
    if (error) throw new Error(error.message)
    return {
      contactId: current.id,
      conversationId: input.currentConversationId,
      merged: false,
      previousContactId: null,
      displayName: input.name,
      widgetVisibleSince,
      matchReason: 'same_contact',
    }
  }

  const existingByPhone = await findExistingContact(
    db,
    input.accountId,
    input.phone,
  )

  let survivor =
    existingByPhone && existingByPhone.id !== current.id
      ? {
          id: existingByPhone.id,
          name: (existingByPhone.name as string | null) ?? null,
          email: (existingByPhone.email as string | null) ?? null,
          phone: existingByPhone.phone,
          website_visitor_key:
            (existingByPhone.website_visitor_key as string | null) ?? null,
        }
      : null

  // Soft phone matches (trunk variants) still require exact normalized equality
  // for automatic merge — fuzzy-only hits are not auto-merged.
  if (survivor && existingByPhone && !isExactMatch(existingByPhone, input.phone)) {
    survivor = null
  }

  let matchReason: ResolveContactFormResult['matchReason'] = 'new_phone'

  if (!survivor) {
    const byEmail = await findByEmailSafe(
      db,
      input.accountId,
      input.email,
      input.name,
      current.id,
    )
    if (byEmail) {
      // If that email contact already has a different phone, do not steal it.
      const theirPhone = normalizeKey(byEmail.phone || '')
      if (!theirPhone || theirPhone === phoneNorm) {
        survivor = byEmail
        matchReason = 'email_merge'
      }
    }
  } else {
    matchReason = 'phone_merge'
  }

  if (!survivor) {
    const { error } = await db
      .from('contacts')
      .update({
        name: input.name,
        phone: input.phone,
        email: input.email,
      })
      .eq('id', current.id)
      .eq('account_id', input.accountId)
    if (error) throw new Error(error.message)
    return {
      contactId: current.id,
      conversationId: input.currentConversationId,
      merged: false,
      previousContactId: null,
      displayName: input.name,
      widgetVisibleSince,
      matchReason: 'new_phone',
    }
  }

  // --- Merge anonymous visitor into existing contact (CRM identity) ---
  const visitorKey = current.website_visitor_key

  const { data: survivorConv } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', input.accountId)
    .eq('contact_id', survivor.id)
    .maybeSingle()

  let targetConversationId = survivorConv?.id ?? null

  if (!targetConversationId) {
    const { error: convErr } = await db
      .from('conversations')
      .update({ contact_id: survivor.id })
      .eq('id', input.currentConversationId)
      .eq('account_id', input.accountId)
    if (convErr) throw new Error(convErr.message)
    targetConversationId = input.currentConversationId
  } else if (targetConversationId !== input.currentConversationId) {
    // Move only this session's messages into the survivor thread (agents see
    // continuity). Older survivor history stays for agents; the widget filters
    // by widgetVisibleSince so prior chats are not shown to the browser visitor.
    await db
      .from('messages')
      .update({ conversation_id: targetConversationId })
      .eq('conversation_id', input.currentConversationId)
      .gte('created_at', widgetVisibleSince)

    // Any leftover messages on the anon conversation (should be none for new
    // sessions) stay orphaned briefly then go with conversation delete — prefer
    // moving them for agent completeness without exposing in widget.
    await db
      .from('messages')
      .update({ conversation_id: targetConversationId })
      .eq('conversation_id', input.currentConversationId)

    // Re-point enquiries created on this anonymous conversation only.
    await db
      .from('enquiries')
      .update({
        conversation_id: targetConversationId,
        contact_id: survivor.id,
      })
      .eq('conversation_id', input.currentConversationId)
  }

  if (visitorKey) {
    const { error: clearKeyErr } = await db
      .from('contacts')
      .update({ website_visitor_key: null })
      .eq('id', current.id)
    if (clearKeyErr) throw new Error(clearKeyErr.message)
  }

  const survivorPatch: Record<string, unknown> = {
    name: input.name || survivor.name,
    email: input.email || survivor.email,
  }
  // Only set phone when survivor has none (email-merge path).
  if (!normalizeKey(survivor.phone || '')) {
    survivorPatch.phone = input.phone
  }
  if (visitorKey) survivorPatch.website_visitor_key = visitorKey

  const { error: survivorErr } = await db
    .from('contacts')
    .update(survivorPatch)
    .eq('id', survivor.id)
    .eq('account_id', input.accountId)
  if (survivorErr) throw new Error(survivorErr.message)

  const { error: sessErr } = await db
    .from('website_visitor_sessions')
    .update({
      contact_id: survivor.id,
      conversation_id: targetConversationId,
    })
    .eq('id', input.sessionId)
  if (sessErr) throw new Error(sessErr.message)

  if (targetConversationId !== input.currentConversationId) {
    await db
      .from('conversations')
      .delete()
      .eq('id', input.currentConversationId)
      .eq('account_id', input.accountId)
  }

  await db
    .from('contacts')
    .delete()
    .eq('id', current.id)
    .eq('account_id', input.accountId)

  return {
    contactId: survivor.id,
    conversationId: targetConversationId!,
    merged: true,
    previousContactId: current.id,
    displayName: input.name || survivor.name || 'there',
    widgetVisibleSince,
    matchReason,
  }
}
