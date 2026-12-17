import { log } from '@/lib/observability/log'
import { supabaseAdmin } from '@/lib/supabase/admin'

/**
 * Leaves a row in `audit_log` for an action that changes no row, such as an
 * export. Everything else is recorded by the triggers of migration 081, with
 * the author that `supabaseAdmin(userId)` or `withRoute` declares.
 *
 * Throws when it cannot be written: an export nobody can trace must not leave.
 */
export async function recordAudit(
  ctx: { accountId: string; userId: string },
  action: `${string}.${string}`,
  details: Record<string, string | number | boolean> = {}
): Promise<void> {
  const { error } = await supabaseAdmin().rpc('record_audit_event', {
    p_account: ctx.accountId, p_actor: ctx.userId, p_action: action, p_details: details,
  })
  if (!error) return
  log.error('audit.failed', { accountId: ctx.accountId, userId: ctx.userId, action, error })
  throw error
}
