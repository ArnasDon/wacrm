import { timingSafeEqual } from 'node:crypto'
import { drainCallJobs } from '@/lib/calls/jobs'

export const maxDuration = 60

export async function POST(request: Request) {
  const configured = process.env.AUTOMATION_CRON_SECRET
  if (!configured) return Response.json({ error: 'Scheduler unavailable' }, { status: 503 })
  const expected = Buffer.from(configured)
  const provided = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    await drainCallJobs()
    return Response.json({ success: true })
  } catch {
    console.error('[calls/cron] One or more call jobs failed')
    return Response.json({ error: 'Job processing failed' }, { status: 500 })
  }
}
