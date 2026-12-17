import { supabaseAdmin } from '@/lib/supabase/admin'
import type { CronResult } from './cron'
import { log } from './log'

/**
 * Records with a term (PRIV-007, DB-004). The term of each one is in
 * `purge_technical_records`, migration 081; messages have none and are never
 * here. Waits go before logs, which they reference.
 */
export const PURGED_RECORDS = [
  'automation_pending_executions',
  'automation_logs',
  'flow_run_events',
  'flow_run_vars',
  'notifications',
  'ai_reply_dispatches',
  'ai_conversation_state_events',
  'call_sdp',
  'pending_message_statuses',
  'background_jobs',
  'send_requests',
  'ai_usage_log',
  'audit_log',
] as const

const BATCH = 1000

/**
 * One batch of each in turn, so a failing or endless table does not stop the
 * rest. What does not fit waits a day.
 */
export async function purgeTechnicalRecords({ budgetMs = 45_000 } = {}): Promise<CronResult> {
  const deadline = Date.now() + budgetMs
  const purged: Record<string, number> = {}
  let failed = 0
  let left: readonly string[] = PURGED_RECORDS
  while (left.length > 0 && Date.now() < deadline) {
    const more: string[] = []
    for (const kind of left) {
      if (Date.now() >= deadline) break
      const { data, error } = await supabaseAdmin().rpc('purge_technical_records', { p_kind: kind, p_limit: BATCH })
      if (error) {
        log.error('retention.failed', { code: kind, error })
        failed += 1
        continue
      }
      const count = data as number
      if (count > 0) purged[kind] = (purged[kind] ?? 0) + count
      if (count === BATCH) more.push(kind)
    }
    left = more
  }
  for (const [kind, rows] of Object.entries(purged)) log.event('retention.purged', { code: kind, rows })
  return { processed: Object.values(purged).reduce((sum, rows) => sum + rows, 0), failed, purged }
}
