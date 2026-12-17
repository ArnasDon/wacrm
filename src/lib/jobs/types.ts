/** What a handler knows about the job it is running. */
export interface JobContext {
  id: number
  accountId: string
  kind: string
  /** 1 the first time. Above 1, an earlier attempt failed or was cut short. */
  attempt: number
  /** When it was enqueued, by the database clock. */
  createdAt: string
  /** When the first attempt began, by the same clock. */
  startedAt: string
  /** Aborted when the job runs past its time limit or loses its lease. */
  signal: AbortSignal
}

/**
 * Runs one job. Throwing schedules another attempt, so it must be safe to
 * repeat from the start: a process can also die halfway. Throw
 * `PermanentJobError` when repeating would not help.
 */
export type JobHandler<T> = (payload: T, job: JobContext) => Promise<void>

export interface HandlerOptions {
  /** Attempts before the job is left as `failed`. Default 5. */
  maxAttempts?: number
  /** Wait before attempts 2, 3, …; the last value repeats. Default 5 s, 30 s, 2 min, 10 min. */
  backoffMs?: readonly number[]
  /** Jobs of this kind running at once, across every process. Default 4. */
  concurrency?: number
  /** The same, within one account. Default 2. */
  perAccount?: number
  /** Time limit of one attempt. Default 5 min. */
  timeoutMs?: number
}

export interface EnqueueOptions {
  /** One job per account, kind and key for as long as its row exists (7 days once done, 30 if failed). */
  dedupeKey?: string | null
  /** Not before this moment. Default: now. */
  runAt?: Date | null
  /**
   * Jobs of the same account and kind that share this key run one at a time,
   * in the order they were enqueued. One waiting for its `runAt` or for a
   * retry holds back those behind it.
   */
  orderKey?: string | null
}

export interface EnqueueResult {
  /** Null when `dedupeKey` was already taken. */
  id: number | null
  created: boolean
}

export interface DrainResult {
  /** Jobs finished. */
  processed: number
  /** Jobs given up for good. A scheduled retry is not one of them. */
  failed: number
  /** Jobs that will be attempted again. */
  retried: number
  /** When the oldest job still waiting was due, or null when nothing is late. */
  oldestPendingAt: string | null
}

/** Ends the job as `failed` without further attempts. */
export class PermanentJobError extends Error {
  override name = 'PermanentJobError'
}
