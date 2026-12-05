// ============================================================
// PUT /api/platform/accounts/[id]/plan
//   { plan_id: uuid | null, period?: monthly|quarterly|half_yearly|yearly, charge?: boolean, code?: string }
//
// Put a client on a plan (a new period starts now), or take them off
// one (plan_id null: unmetered again). With `charge` (the default) the
// plan price is taken from the wallet first, and the change is refused
// when the balance is short. Either way, a suspension that billing
// imposed for an expired plan is lifted (migration 064).
// Platform admins only.
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { BILLING_REASON_KEYS, requirePlatformAdmin } from '@/lib/platform/admin'
import { isUuid, parsePlanAssignment } from '@/lib/billing/validate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

const REASON_STATUS: Record<string, [string, number]> = {
  account_not_found: ['platform.notFound', 404],
  plan_not_found: ['billing.invalidPlan', 400],
  insufficient_balance: ['billing.insufficientBalance', 409],
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId, admin } = await requirePlatformAdmin()
    const limit = await checkRateLimit(`platform:billing:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: t('platform.notFound') }, { status: 404 })

    const parsed = parsePlanAssignment(await request.json().catch(() => null))
    if (!parsed.ok) {
      return NextResponse.json({ error: t(`billing.${parsed.error}`) }, { status: 400 })
    }

    const { data, error } = await admin.rpc('billing_assign_plan', {
      p_account_id: id,
      p_plan_id: parsed.value.planId,
      p_period: parsed.value.period,
      p_charge: parsed.value.charge,
      p_admin: userId,
      p_code: parsed.value.code,
    })
    if (error) {
      console.error('[PUT /api/platform/accounts/[id]/plan] rpc error:', error)
      return NextResponse.json({ error: t('billing.updateFailed') }, { status: 500 })
    }
    const row = Array.isArray(data) ? data[0] : data
    if (!row?.ok) {
      const reason = row?.reason as string
      const [key, status] =
        REASON_STATUS[reason] ??
        (BILLING_REASON_KEYS[reason] ? [`billing.${BILLING_REASON_KEYS[reason]}`, 400] : ['billing.updateFailed', 500])
      return NextResponse.json({ error: t(key) }, { status })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
