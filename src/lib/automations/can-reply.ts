import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * True when the person belongs to the account and may answer its chats.
 * Needs the service-role client: only it can ask about someone else.
 */
export async function canReply(
  db: SupabaseClient,
  accountId: string,
  userId: string,
): Promise<boolean> {
  const { data, error } = await db.rpc('account_user_has_permission', {
    target_account_id: accountId,
    target_user_id: userId,
    target_permission: 'conversations.write',
  })
  if (error) throw new Error(`permission lookup failed: ${error.message}`)
  return data === true
}
