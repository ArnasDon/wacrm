// ============================================================
// POST /api/billing/cancel   { cancel: boolean }
//
// Cancel the subscription (or undo a cancellation). A cancelled plan
// keeps working until the end of the current period, then ends: no
// renewal, no wallet charge, no grace period (migration 066).
// Owners and admins only.
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { requireBillingActor } from '@/lib/billing/actor'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function POST(request: Request) {
  try {
    const { userId, accountId, db } = await requireBillingActor('admin')
    const limit = await checkRateLimit(`billing:cancel:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    if (typeof body.cancel !== 'boolean') {
      return NextResponse.json({ error: t('billing.invalidBody') }, { status: 400 })
    }
    const { data, error } = await db
      .from('account_billing')
      .update({ cancel_at_period_end: body.cancel, updated_at: new Date().toISOString() })
      .eq('account_id', accountId)
      .eq('plan_status', 'active')
      .select('cancel_at_period_end, current_period_end')
      .maybeSingle()
    if (error) {
      console.error('[POST /api/billing/cancel]', error)
      return NextResponse.json({ error: t('billing.updateFailed') }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: t('billing.noActivePlan') }, { status: 409 })
    return NextResponse.json(data)
  } catch (err) {
    return toErrorResponse(err)
  }
}
