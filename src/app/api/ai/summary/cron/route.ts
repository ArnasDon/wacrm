import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { embedPendingChunks } from '@/lib/ai/knowledge'
import { runAiSummaryJobs } from '@/lib/ai/summary'
import { AiError } from '@/lib/ai/types'
import { supabaseAdmin } from '@/lib/supabase/admin'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Most summaries only add the new messages and take one call. The time budget
// of the queue is what really bounds a tick.
const JOBS_PER_TICK = 20

/** Advance due account schedules, drain their shared conversation queue and
 * complete the knowledge vectors that are still missing. */
export async function GET(request: Request) {
  const secret = process.env.AUTOMATION_CRON_SECRET
  if (!secret) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503, headers: NO_STORE })
  }

  const expected = Buffer.from(secret)
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
  }

  try {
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
    if (purgeError) console.warn('[ai summary cron] expired memory cleanup failed')
    const embedded = await embedPendingChunks(admin).catch((error) => {
      console.warn('[ai summary cron] embeddings pending', error instanceof AiError ? error.code : 'embedding_job_failed')
      return 0
    })
    return NextResponse.json({ batches, queued, ...work, embedded }, { headers: NO_STORE })
  } catch (error) {
    console.error('[ai summary cron] failed', (error as { code?: string } | null)?.code)
    return NextResponse.json({ error: 'Summary processing failed' }, { status: 500, headers: NO_STORE })
  }
}
