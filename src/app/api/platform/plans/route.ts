// ============================================================
// /api/platform/plans        Platform admins only (migration 064).
//
//   GET  — every plan, active first, with how many clients are on it.
//   POST — create a plan.
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { requirePlatformAdmin } from '@/lib/platform/admin'
import { parsePlanInput } from '@/lib/billing/validate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function GET() {
  try {
    const { admin } = await requirePlatformAdmin()
    const [plans, usage] = await Promise.all([
      admin
        .from('billing_plans')
        .select('*')
        .order('is_active', { ascending: false })
        .order('created_at', { ascending: true }),
      admin.from('account_billing').select('plan_id').not('plan_id', 'is', null),
    ])
    if (plans.error || usage.error) {
      console.error('[GET /api/platform/plans]', plans.error ?? usage.error)
      return NextResponse.json({ error: t('billing.loadFailed') }, { status: 500 })
    }
    const counts = new Map<string, number>()
    for (const row of usage.data ?? []) {
      const key = row.plan_id as string
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return NextResponse.json({
      plans: (plans.data ?? []).map((p) => ({ ...p, client_count: counts.get(p.id) ?? 0 })),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { userId, admin } = await requirePlatformAdmin()
    const limit = await checkRateLimit(`platform:billing:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const parsed = parsePlanInput(await request.json().catch(() => null), false)
    if (!parsed.ok) {
      return NextResponse.json({ error: t(`billing.${parsed.error}`) }, { status: 400 })
    }
    const { data, error } = await admin.from('billing_plans').insert(parsed.value).select('*').single()
    if (error) {
      console.error('[POST /api/platform/plans] insert error:', error)
      return NextResponse.json({ error: t('billing.updateFailed') }, { status: 500 })
    }
    return NextResponse.json({ plan: data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
