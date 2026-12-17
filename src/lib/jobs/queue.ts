import { supabaseAdmin } from '@/lib/supabase/admin'
import type { EnqueueOptions, EnqueueResult } from './types'

export interface NewJob extends EnqueueOptions {
  kind: string
  accountId: string
  payload: unknown
}

/**
 * Writes a job down and returns. It runs on the next `drainJobs()`: call
 * `after(() => drainJobs())` to start at once; otherwise the cron picks it up
 * within a minute. Throws if the job could not be saved.
 */
export async function enqueue(
  kind: string,
  accountId: string,
  payload: unknown,
  options: EnqueueOptions = {},
): Promise<EnqueueResult> {
  const [result] = await enqueueMany([{ kind, accountId, payload, ...options }])
  return result
}

/** All of them or none, in this order. One result per job, in the same order. */
export async function enqueueMany(jobs: NewJob[]): Promise<EnqueueResult[]> {
  return (await insertJobs(jobs)).map((row) => ({ id: row?.id ?? null, created: row !== null }))
}

export const DEFAULT_LEASE_MS = 90_000

export interface ClaimedJob {
  id: number
  account_id: string
  kind: string
  payload: unknown
  attempts: number
  lease_token: string
  created_at: string
  started_at: string
}

/**
 * Like `enqueueMany`, but the jobs marked `reserved` are born in the hands of
 * the caller, who runs them with `runReserved`. If it dies first, the queue
 * takes them over. Null for the jobs that already existed.
 */
export async function insertJobs(
  jobs: Array<NewJob & { reserved?: boolean }>,
): Promise<Array<ClaimedJob | null>> {
  if (jobs.length === 0) return []
  const list = jobs.map((job) => ({ ...job, payload: storable(job.payload) }))
  const { data, error } = await supabaseAdmin().rpc('enqueue_background_jobs', {
    p_jobs: list.map((job) => ({
      account_id: job.accountId,
      kind: job.kind,
      payload: job.payload,
      order_key: job.orderKey ?? null,
      dedupe_key: job.dedupeKey ?? null,
      run_at: job.runAt?.toISOString() ?? null,
      lease_seconds: job.reserved ? DEFAULT_LEASE_MS / 1000 : null,
    })),
  })
  if (error) throw error

  // Rows come back in insertion order, without the jobs that already existed.
  const rows = [...(data as Array<Omit<ClaimedJob, 'payload'> & { dedupe_key: string | null }>)]
  return list.map((job) => {
    const [row] = rows
    const mine =
      row?.account_id === job.accountId && row.kind === job.kind && row.dedupe_key === (job.dedupeKey ?? null)
    return mine ? { ...rows.shift()!, payload: job.payload } : null
  })
}

/** Postgres cannot store these characters, and one would reject the whole list. */
function storable(payload: unknown): unknown {
  return JSON.parse(JSON.stringify(payload ?? null), (_key, value) =>
    typeof value === 'string' ? value.replaceAll('\0', '').toWellFormed() : value,
  )
}

/**
 * Accounts whose new work goes through the queue. Off unless an operator
 * turned it on. Whatever is already queued gets finished either way.
 */
export async function queueEnabledAccounts(accountIds: readonly string[]): Promise<Set<string>> {
  if (accountIds.length === 0) return new Set()
  const { data, error } = await supabaseAdmin()
    .from('account_job_settings')
    .select('account_id')
    .in('account_id', [...new Set(accountIds)])
    .eq('queue_enabled', true)
  if (error) throw error
  return new Set(data.map((row) => row.account_id as string))
}

export async function isQueueEnabled(accountId: string): Promise<boolean> {
  return (await queueEnabledAccounts([accountId])).has(accountId)
}
