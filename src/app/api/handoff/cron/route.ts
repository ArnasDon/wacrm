import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { enqueueReminders, processHandoffJob } from '@/lib/handoff/notifications'
import { retryHandoffLines } from '@/lib/handoff/complete'

export const maxDuration = 60
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) return NextResponse.json({ error: 'Cron not configured' }, { status: 503 })
  const a = Buffer.from(expected), b = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  if (a.length !== b.length || !timingSafeEqual(a, b))
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const db = supabaseAdmin()
  await retryHandoffLines(db)
  await enqueueReminders(db)
  const { data: jobs, error } = await db.from('handoff_jobs').select('id')
    .is('completed_at', null).order('created_at').limit(100)
  if (error) return NextResponse.json({ error: 'Queue unavailable' }, { status: 500 })
  for (const job of jobs ?? []) await processHandoffJob(db, job.id)
  return NextResponse.json({ processed: jobs?.length ?? 0 })
}

