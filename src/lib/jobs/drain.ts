import { log, withLogContext } from '@/lib/observability/log'
import { describeError } from '@/lib/observability/redact'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { DEFAULT_LEASE_MS, type ClaimedJob } from './queue'
import { registeredHandlers, type RegisteredHandler } from './registry'
import { PermanentJobError, type DrainResult } from './types'

export interface DrainOptions {
  /** Stop taking jobs after this long. The ones in progress are awaited. */
  budgetMs?: number
  /** Only these kinds. Default: every registered one. */
  kinds?: readonly string[]
  /** How long a dead process keeps its jobs. Renewed while the job runs. */
  leaseMs?: number
}

const DEFAULT_BUDGET_MS = 45_000

// On shutdown the server waits for what `after()` started. Taking more jobs
// then would only get them cut short: the next process picks them up.
const shutdown = globalThis as typeof globalThis & { __jobsStopping?: boolean }
function watchShutdown() {
  if (shutdown.__jobsStopping !== undefined) return
  shutdown.__jobsStopping = false
  process.once('SIGTERM', () => {
    shutdown.__jobsStopping = true
  })
}

/**
 * Runs the jobs that are due, oldest first within each account, and resolves
 * when there are none left or the time is up. Safe to call from several places
 * at once: the limits live in the database, so calls share the work.
 *
 * Throws if the queue itself cannot be read.
 */
export async function drainJobs(options: DrainOptions = {}): Promise<DrainResult> {
  await import('./handlers')
  watchShutdown()
  const { budgetMs = DEFAULT_BUDGET_MS, leaseMs = DEFAULT_LEASE_MS } = options
  const handlers = new Map(
    [...registeredHandlers()].filter(([kind]) => !options.kinds || options.kinds.includes(kind)),
  )
  const lanes = Object.fromEntries(
    [...handlers].map(([kind, h]) => [kind, { total: h.concurrency, account: h.perAccount }]),
  )
  const deadline = Date.now() + budgetMs
  const tally = { done: 0, failed: 0, retried: 0, lost: 0 }
  const workers = new Set<Promise<void>>()
  let broken: unknown

  const claim = async (): Promise<ClaimedJob | null> => {
    const { data, error } = await supabaseAdmin()
      .rpc('claim_background_job', { p_lanes: lanes, p_lease_seconds: leaseMs / 1000 })
      .maybeSingle()
    if (error) throw error
    return data as ClaimedJob | null
  }
  const work = async () => {
    while (!broken && !shutdown.__jobsStopping && Date.now() < deadline) {
      const job = await claim()
      if (!job) return
      // While this one runs, another worker looks for more. The database
      // refuses once the limits are reached.
      hire()
      tally[await runJob(job, handlers.get(job.kind)!, leaseMs)] += 1
    }
  }
  const hire = () => {
    const worker: Promise<void> = work()
      .catch((error) => {
        broken ??= error
      })
      .finally(() => workers.delete(worker))
    workers.add(worker)
  }

  if (handlers.size > 0) hire()
  while (workers.size > 0) await Promise.all(workers)
  if (broken) throw broken

  return {
    processed: tally.done,
    failed: tally.failed,
    retried: tally.retried,
    oldestPendingAt: await oldestPendingAt(),
  }
}

async function oldestPendingAt(): Promise<string | null> {
  const { data, error } = await supabaseAdmin()
    .from('background_jobs')
    .select('run_at')
    .eq('status', 'pending')
    .lte('run_at', new Date().toISOString())
    .order('run_at')
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return (data?.run_at as string | undefined) ?? null
}

/** Runs a job its caller enqueued with a lease. */
export async function runReserved(job: ClaimedJob): Promise<void> {
  await import('./handlers')
  await runJob(job, registeredHandlers().get(job.kind)!)
}

/** Runs a job already reserved and records how it ended. Never throws. */
async function runJob(
  job: ClaimedJob,
  handler: RegisteredHandler,
  leaseMs = DEFAULT_LEASE_MS,
): Promise<'done' | 'retried' | 'failed' | 'lost'> {
  return withLogContext({ accountId: job.account_id, job: job.kind, jobId: job.id }, async () => {
    // Every earlier attempt ended without saying so: it takes the process down.
    if (job.attempts > handler.maxAttempts) {
      log.error('job.failed', { code: 'interrupted', attempts: job.attempts - 1 })
      return (await finish(job, 'failed', { error: 'interrupted' })) ? 'failed' : 'lost'
    }

    const stop = new AbortController()
    const heartbeat = setInterval(async () => {
      const { data, error } = await supabaseAdmin().rpc('extend_background_job', {
        p_id: job.id,
        p_token: job.lease_token,
        p_lease_seconds: leaseMs / 1000,
      })
      if (!error && data === false) stop.abort(new Error('lease lost'))
    }, leaseMs / 3)
    const limit = setTimeout(() => stop.abort(new Error('time limit reached')), handler.timeoutMs)

    let failure: { error: unknown } | undefined
    try {
      await Promise.race([
        handler.run(job.payload, {
          id: job.id,
          accountId: job.account_id,
          kind: job.kind,
          attempt: job.attempts,
          createdAt: job.created_at,
          startedAt: job.started_at,
          signal: stop.signal,
        }),
        new Promise((_, reject) => {
          stop.signal.addEventListener('abort', () => reject(stop.signal.reason), { once: true })
        }),
      ])
    } catch (error) {
      failure = { error }
    } finally {
      clearInterval(heartbeat)
      clearTimeout(limit)
    }

    if (!failure) return (await finish(job, 'done')) ? 'done' : 'lost'

    const { code, message } = describeError(failure.error)
    const error = [code, message].filter(Boolean).join(': ')
    if (failure.error instanceof PermanentJobError || job.attempts >= handler.maxAttempts) {
      log.error('job.failed', { error: failure.error, attempts: job.attempts })
      return (await finish(job, 'failed', { error })) ? 'failed' : 'lost'
    }
    const { backoffMs } = handler
    const retryMs = backoffMs[Math.min(job.attempts, backoffMs.length) - 1] ?? 0
    log.warn('job.retried', { error: failure.error, attempts: job.attempts, retry_ms: retryMs })
    return (await finish(job, 'retry', { error, retryMs })) ? 'retried' : 'lost'
  })
}

/**
 * False when the result was not saved: the lease is someone else's now, or the
 * database is unreachable and the lease will expire. Either way it runs again.
 */
async function finish(
  job: ClaimedJob,
  outcome: 'done' | 'retry' | 'failed',
  detail: { error?: string; retryMs?: number } = {},
): Promise<boolean> {
  for (let left = 3; ; left--) {
    const { data, error } = await supabaseAdmin().rpc('finish_background_job', {
      p_id: job.id,
      p_token: job.lease_token,
      p_outcome: outcome,
      p_retry_seconds: (detail.retryMs ?? 0) / 1000,
      p_error: detail.error ?? null,
    })
    if (!error) {
      if (data !== true) log.warn('job.lease_lost', { code: outcome })
      return data === true
    }
    if (left === 1) {
      log.error('job.result_not_saved', { code: outcome, error })
      return false
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}
