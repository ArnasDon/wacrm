import type { SupabaseClient } from '@supabase/supabase-js'

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

/**
 * True when the conversation belongs to the account and, if given, to the
 * contact. The engines write with the service role, so nothing else checks it.
 */
export async function conversationInScope(
  db: SupabaseClient,
  conversationId: unknown,
  accountId: string,
  contactId?: string | null,
): Promise<boolean> {
  if (typeof conversationId !== 'string' || !UUID.test(conversationId)) return false
  const { data, error } = await db
    .from('conversations')
    .select('contact_id')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (error) throw new Error(`conversation lookup failed: ${error.message}`)
  return !!data && (!contactId || data.contact_id === contactId)
}

/** Call before reaching Meta: a delivered message cannot be undone. */
export async function assertConversationInScope(
  db: SupabaseClient,
  target: { conversationId: string; accountId: string; contactId: string },
): Promise<void> {
  if (!(await conversationInScope(db, target.conversationId, target.accountId, target.contactId))) {
    throw new Error('conversation not found for this contact')
  }
}
