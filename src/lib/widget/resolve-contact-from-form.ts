import type { SupabaseClient } from '@supabase/supabase-js'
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
}

/**
 * Apply website chat form details onto the CRM contact model.
 * Phone is the identity key — if it already exists on another contact,
 * merge the anonymous visitor into that survivor and keep one thread.
 */
export async function resolveContactFromForm(
  db: SupabaseClient,
  input: ResolveContactFormInput,
): Promise<ResolveContactFormResult> {
  const phoneNorm = normalizePhone(input.phone)
  if (!phoneNorm || phoneNorm.length < 8) {
    throw new Error('Valid phone number is required')
  }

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
  if (current.phone_normalized === phoneNorm) {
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
    }
  }

  const { data: survivor } = await db
    .from('contacts')
    .select('id, name, email, phone, website_visitor_key')
    .eq('account_id', input.accountId)
    .eq('phone_normalized', phoneNorm)
    .neq('id', input.currentContactId)
    .maybeSingle()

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
    }
  }

  // --- Merge anonymous visitor into existing phone contact ---
  const visitorKey = current.website_visitor_key

  const { data: survivorConv } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', input.accountId)
    .eq('contact_id', survivor.id)
    .maybeSingle()

  let targetConversationId = survivorConv?.id ?? null

  if (!targetConversationId) {
    // Survivor has no thread yet — retarget this conversation onto them.
    const { error: convErr } = await db
      .from('conversations')
      .update({ contact_id: survivor.id })
      .eq('id', input.currentConversationId)
      .eq('account_id', input.accountId)
    if (convErr) throw new Error(convErr.message)
    targetConversationId = input.currentConversationId
  } else if (targetConversationId !== input.currentConversationId) {
    await db
      .from('messages')
      .update({ conversation_id: targetConversationId })
      .eq('conversation_id', input.currentConversationId)

    await db
      .from('enquiries')
      .update({
        conversation_id: targetConversationId,
        contact_id: survivor.id,
      })
      .eq('conversation_id', input.currentConversationId)

    await db
      .from('enquiries')
      .update({
        contact_id: survivor.id,
        conversation_id: targetConversationId,
      })
      .eq('contact_id', input.currentContactId)
      .eq('account_id', input.accountId)
  }

  // Free visitor key on anon, then attach to survivor (unique per account).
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

  // Drop orphan anon conversation if messages were moved away.
  if (targetConversationId !== input.currentConversationId) {
    await db
      .from('conversations')
      .delete()
      .eq('id', input.currentConversationId)
      .eq('account_id', input.accountId)
  }

  // Anon contact should now be unreferenced — remove if possible.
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
  }
}
