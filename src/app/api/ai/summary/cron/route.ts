import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { runAiSummaryJobs } from '@/lib/ai/summary'
import { supabaseAdmin } from '@/lib/supabase/admin'

const NO_STORE = { 'Cache-Control': 'no-store' }

/** Advance due account schedules and drain their shared conversation queue. */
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

    const work = await runAiSummaryJobs(admin, { limit: 4 })
    const { error: purgeError } = await admin.rpc('prune_expired_ai_memory')
    if (purgeError) console.warn('[ai summary cron] expired memory cleanup failed')
    return NextResponse.json({ batches, queued, ...work }, { headers: NO_STORE })
  } catch (error) {
    console.error('[ai summary cron] failed', error)
    return NextResponse.json({ error: 'Summary processing failed' }, { status: 500, headers: NO_STORE })
  }
}
