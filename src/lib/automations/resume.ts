import { supabaseAdmin } from '@/lib/supabase/admin'
import { log } from '@/lib/observability/log'
import { resumePendingExecution, type PendingExecution } from './engine'

/** Without news for this long, whoever was running it is gone. */
const STALE_MS = 15 * 60_000
const MAX_PER_RUN = 200
const MAX_TIME_MS = 50_000

export interface SweepResult {
  processed: number
  failed: number
  /** When the oldest wait still to be attended was due, or null. */
  oldestPendingAt: string | null
}

/**
 * Continues the automations whose wait is over, plus those a process left
 * halfway. Rows are claimed one at a time, so two calls at once share the work.
 * Throws when the database cannot say what is due.
 */
export async function resumeDueAutomations(): Promise<SweepResult> {
  const db = supabaseAdmin()
  const deadline = Date.now() + MAX_TIME_MS
  let processed = 0
  let failed = 0

  while (processed + failed < MAX_PER_RUN && Date.now() < deadline) {
    const token = crypto.randomUUID()
    const { data, error } = await db.rpc('claim_automation_wait', {
      p_token: token,
      p_stale_seconds: STALE_MS / 1000,
    })
    if (error) throw error
    const row = (data as (PendingExecution & { status: string })[] | null)?.[0]
    if (!row) break
    const ok = await resumePendingExecution(row, { token, interrupted: row.status === 'running' })
    if (ok) processed += 1
    else failed += 1
  }

  // A run cut short before its first wait has nothing to resume it.
  const { data: cut, error: cutError } = await db
    .from('automation_logs')
    .update({ status: 'failed', error_message: 'interrupted before finishing; not repeated' })
    .eq('status', 'running')
    .lt('created_at', new Date(Date.now() - STALE_MS).toISOString())
    .select('id')
  if (cutError) throw cutError
  if (cut.length > 0) log.warn('automation.interrupted', { count: cut.length })

  const { data: oldest, error: oldestError } = await db
    .from('automation_pending_executions')
    .select('run_at')
    .eq('status', 'pending')
    .lte('run_at', new Date().toISOString())
    .order('run_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (oldestError) throw oldestError

  return { processed, failed: failed + cut.length, oldestPendingAt: (oldest?.run_at as string | undefined) ?? null }
}
