import { embedPendingChunks } from '@/lib/ai/knowledge'
import { runAiSummaryJobs } from '@/lib/ai/summary'
import { AiError } from '@/lib/ai/types'
import { withCron } from '@/lib/observability/cron'
import { log } from '@/lib/observability/log'
import { supabaseAdmin } from '@/lib/supabase/admin'

// Most summaries only add the new messages and take one call. The time budget
// of the queue is what really bounds a tick.
const JOBS_PER_TICK = 20

/** Advance due account schedules, drain their shared conversation queue and
 * complete the knowledge vectors that are still missing. */
export const GET = withCron('ai-summary', async () => {
  const admin = supabaseAdmin()
  let batches = 0
  let queued = 0
  while (batches < 4) {
    const { data, error } = await admin.rpc('enqueue_due_ai_summary_jobs')
    if (error) throw error
    const batch = data?.[0]
    if (!batch) break
    batches += 1
    queued += batch.queued
  }

  const work = await runAiSummaryJobs(admin, { limit: JOBS_PER_TICK })
  const { error: purgeError } = await admin.rpc('prune_expired_ai_memory')
  if (purgeError) log.error('ai.memory_purge_failed', { error: purgeError })
  const embedded = await embedPendingChunks(admin).catch((error) => {
    log.warn('ai.embeddings_pending', { code: error instanceof AiError ? error.code : 'embedding_job_failed' })
    return 0
  })
  // A retried summary is already scheduled again. When every one of them had
  // to be, nothing is moving.
  const stalled = work.claimed > 0 && work.retried === work.claimed
  return {
    batches, queued, ...work, embedded,
    processed: work.generated + work.skipped,
    failed: (stalled ? work.retried : 0) + (purgeError ? 1 : 0),
  }
})
