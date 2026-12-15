import type { SupabaseClient } from '@supabase/supabase-js'
import { derivePresence, OFFLINE_AFTER_MS } from '@/lib/presence'

/**
 * True when any account member has a fresh online/away heartbeat.
 * Safe for the public widget — never exposes names or user ids.
 */
export async function accountHasAgentOnline(
  db: SupabaseClient,
  accountId: string,
  nowMs: number = Date.now(),
): Promise<boolean> {
  const staleBefore = new Date(nowMs - OFFLINE_AFTER_MS).toISOString()
  const { data, error } = await db
    .from('member_presence')
    .select('status, last_seen_at')
    .eq('account_id', accountId)
    .gte('last_seen_at', staleBefore)
    .limit(20)

  if (error || !data?.length) return false

  return data.some((row) => {
    const status = derivePresence(
      row.status as 'online' | 'away' | undefined,
      row.last_seen_at,
      nowMs,
    )
    return status === 'online' || status === 'away'
  })
}
