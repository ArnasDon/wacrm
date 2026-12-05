import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/automations/admin-client'
import { cronAuthFailure } from '@/lib/cron-auth'
import { sendBillingNotices, type BillingNotice } from '@/lib/billing/notify'

/**
 * The billing cycle (billing_renew_due(), migration 066):
 *   - reminders when a renewal window opens,
 *   - renewal from the wallet when it covers the full period,
 *   - otherwise a grace period with a WhatsApp pay link,
 *   - at the end of grace, a shorter extension the wallet can afford,
 *     one extra grace extension for a nearly empty wallet, or expiry
 *     and suspension,
 *   - cancelled plans end at the end of their period.
 *
 * Hit it on a schedule with the cron secret (`x-cron-secret`, or Vercel
 * Cron's `Authorization: Bearer`). Daily works; hourly makes grace
 * periods end closer to the hour. Each call handles up to 500 accounts
 * and is safe to repeat or overlap.
 */
export async function GET(request: Request) {
  const denied = cronAuthFailure(request)
  if (denied) return denied

  const db = supabaseAdmin()
  const { data, error } = await db.rpc('billing_renew_due')
  if (error) {
    console.error('[billing/cron] cycle failed:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  const { notices = [], ...counts } = (data ?? {}) as Record<string, unknown> & {
    notices?: BillingNotice[]
  }
  const notified = await sendBillingNotices(db, notices)
  const result = { ...counts, notified }
  console.info('[billing/cron]', JSON.stringify(result))
  return NextResponse.json(result)
}
