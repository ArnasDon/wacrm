// AG LABS: cron tick for the Evolution broadcast queue (issue #10).
// Hit every minute by an external pinger with the same x-cron-secret as
// /api/automations/cron. See src/lib/whatsapp/evolution/broadcast-queue.ts.
import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { runEvolutionBroadcastQueue } from '@/lib/whatsapp/evolution/broadcast-queue'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const wanted = Buffer.from(expected)
  if (supplied.length !== wanted.length || !timingSafeEqual(supplied, wanted)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const result = await runEvolutionBroadcastQueue(supabaseAdmin())
    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'queue failed' },
      { status: 500 },
    )
  }
}
