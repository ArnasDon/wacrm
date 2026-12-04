import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/automations/admin-client'

/**
 * Renew plans whose billing period has ended (billing_renew_due(),
 * migration 064). Each due plan is renewed by charging the client's
 * wallet; when the wallet is short, auto-renew is off, or the plan was
 * switched off, the plan expires and the account is suspended until the
 * platform admin renews it.
 *
 * Hit it on a schedule (daily is enough; hourly is fine) with the same
 * `x-cron-secret` header as /api/automations/cron. Each call handles up
 * to 500 due accounts and is safe to repeat or overlap.
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const expectedBuf = Buffer.from(expected)
  if (supplied.length !== expectedBuf.length || !timingSafeEqual(supplied, expectedBuf)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data, error } = await supabaseAdmin().rpc('billing_renew_due')
  if (error) {
    console.error('[billing/cron] renew failed:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  const row = Array.isArray(data) ? data[0] : data
  const result = { renewed: Number(row?.renewed ?? 0), expired: Number(row?.expired ?? 0) }
  if (result.renewed || result.expired) console.info('[billing/cron]', result)
  return NextResponse.json(result)
}
