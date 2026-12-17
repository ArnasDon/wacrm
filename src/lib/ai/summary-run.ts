// ============================================================
// «Generar notas»: create the AI notes that are missing and update the ones
// that fell behind, on request. The work goes to the same queue as the
// automatic summaries (`summary.ts`); this only counts, asks and stops.
// ============================================================
import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'

/** Chats with activity in this many days. Null: all of them. */
export const SUMMARY_RUN_PERIODS = [30, 90, null] as const
export type SummaryRunPeriod = (typeof SUMMARY_RUN_PERIODS)[number]

export type SummaryRunReadiness = 'ready' | 'inactive' | 'missing_key' | 'key_unreadable'

export interface SummaryRunStatus {
  ai: SummaryRunReadiness
  /** Notes to create and to update in the chosen period. */
  missing: number
  outdated: number
  /** Rough minutes until the work under way ends or, without any, that this would take. */
  minutes: number
  run: {
    state: 'running' | 'stopping' | 'stopped' | 'finished'
    startedAt: string
    pending: number
    done: number
    failed: number
    cancelled: number
    error: string | null
  } | null
}

/** The task starts notes for 30 seconds each minute, one after another, and a
 * note takes about 7. Long histories and files take more. */
const NOTES_PER_MINUTE = 4
/** Notes done before their real pace says more than that. */
const PACE_SAMPLE = 10

interface StatusRow {
  missing: number
  outdated: number
  pending: number
  ahead: number
  started_at: string | null
  stopped_at: string | null
  done: number | null
  failed: number | null
  cancelled: number | null
  last_error: string | null
}

export function estimateMinutes(row: StatusRow, now = Date.now()): number {
  const own = row.pending || row.missing + row.outdated
  if (own === 0) return 0
  const elapsed = row.started_at ? (now - Date.parse(row.started_at)) / 60_000 : 0
  const measured = row.pending > 0 && (row.done ?? 0) >= PACE_SAMPLE && elapsed >= 1
  return Math.max(1, Math.ceil(measured
    ? row.pending * elapsed / row.done!
    : (own + row.ahead) / NOTES_PER_MINUTE))
}

async function readiness(db: SupabaseClient, accountId: string): Promise<SummaryRunReadiness> {
  const { data, error } = await db.from('ai_configs')
    .select('is_active, api_key').eq('account_id', accountId).maybeSingle()
  if (error) throw error
  if (!data?.api_key) return 'missing_key'
  try {
    decrypt(data.api_key)
  } catch {
    return 'key_unreadable'
  }
  return data.is_active ? 'ready' : 'inactive'
}

const since = (days: SummaryRunPeriod) =>
  days === null ? null : new Date(Date.now() - days * 86_400_000).toISOString()

/** `db` is the service role: the caller has already authorized the account. */
export async function readSummaryRun(
  db: SupabaseClient,
  accountId: string,
  days: SummaryRunPeriod,
): Promise<SummaryRunStatus> {
  const [ai, { data, error }] = await Promise.all([
    readiness(db, accountId),
    db.rpc('ai_summary_run_status', { p_account: accountId, p_since: since(days) }).single(),
  ])
  if (error) throw error
  const row = data as StatusRow
  return {
    ai,
    missing: row.missing,
    outdated: row.outdated,
    minutes: estimateMinutes(row),
    run: row.started_at === null ? null : {
      state: row.pending > 0
        ? row.stopped_at ? 'stopping' : 'running'
        : row.stopped_at ? 'stopped' : 'finished',
      startedAt: row.started_at,
      pending: row.pending,
      done: row.done ?? 0,
      failed: row.failed ?? 0,
      cancelled: row.cancelled ?? 0,
      error: row.last_error,
    },
  }
}

/** Asking again while one is under way changes nothing. False: the AI cannot be used. */
export async function startSummaryRun(db: SupabaseClient, accountId: string, days: SummaryRunPeriod) {
  if (await readiness(db, accountId) !== 'ready') return false
  const { error } = await db.rpc('start_ai_summary_run', { p_account: accountId, p_since: since(days) })
  if (error) throw error
  return true
}

/** Takes out of the queue what has not started. A note under way is finished. */
export async function stopSummaryRun(db: SupabaseClient, accountId: string) {
  const { error } = await db.rpc('stop_ai_summary_run', { p_account: accountId })
  if (error) throw error
}
