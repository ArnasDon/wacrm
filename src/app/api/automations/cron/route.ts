import { resumePendingExecution } from '@/lib/automations/engine'
import type { AutomationContext } from '@/lib/automations/engine'
import { withCron } from '@/lib/observability/cron'
import { log } from '@/lib/observability/log'
import { supabaseAdmin } from '@/lib/supabase/admin'

const BATCH = 50

/**
 * Reopen snoozed conversations and drain due `automation_pending_executions`
 * rows. Every minute, see docs/operations/tareas-programadas.md.
 *
 * The claim step (status = 'running') serves as a simple lock so
 * overlapping invocations don't double-process rows. Best-effort
 * only; expensive SELECT ... FOR UPDATE is avoided in favor of a
 * two-step UPDATE-by-id.
 */
export const GET = withCron('automations', async () => {
  const { error: snoozeError } = await supabaseAdmin().rpc('reopen_due_conversations')
  if (snoozeError) log.error('snooze.failed', { error: snoozeError })

  const waits = await resumeDueWaits()
  return { ...waits, failed: waits.failed + (snoozeError ? 1 : 0) }
})

async function resumeDueWaits() {
  const admin = supabaseAdmin()
  const { data: due, error } = await admin
    .from('automation_pending_executions')
    .select('*')
    .eq('status', 'pending')
    .lte('run_at', new Date().toISOString())
    .order('run_at', { ascending: true })
    .limit(BATCH)
  if (error) throw error

  let processed = 0
  let failed = 0
  for (const row of due) {
    const { data: claim, error: claimError } = await admin
      .from('automation_pending_executions')
      .update({ status: 'running' })
      .eq('id', row.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle()
    if (claimError) throw claimError
    if (!claim) continue

    await resumePendingExecution({
      id: row.id as string,
      automation_id: row.automation_id as string,
      // account_id is NOT NULL on automation_pending_executions
      // post-017; the engine uses it for tenant-scoped lookups.
      account_id: row.account_id as string,
      user_id: row.user_id as string,
      contact_id: (row.contact_id as string | null) ?? null,
      log_id: (row.log_id as string | null) ?? null,
      parent_step_id: (row.parent_step_id as string | null) ?? null,
      branch: (row.branch as 'yes' | 'no' | null) ?? null,
      next_step_position: row.next_step_position as number,
      context: (row.context as AutomationContext) ?? {},
    })
    processed++

    // The engine records the outcome instead of throwing: a failed step, in the
    // history. A run stopped because its automation was turned off is not one.
    const { data: after, error: outcomeError } = await admin
      .from('automation_pending_executions')
      .select('status, automations!inner(is_active), automation_logs(status)')
      .eq('id', row.id)
      .maybeSingle<{
        status: string
        automations: { is_active: boolean }
        automation_logs: { status: string } | null
      }>()
    if (outcomeError) throw outcomeError
    const stopped = after?.status !== 'done' && after?.automations.is_active
    if (after && (stopped || after.automation_logs?.status === 'failed')) failed++
  }
  return {
    processed,
    failed,
    // A full batch leaves work behind: say since when the rest has been due.
    oldestPendingAt: due.length === BATCH ? (due.at(-1)!.run_at as string) : null,
  }
}
