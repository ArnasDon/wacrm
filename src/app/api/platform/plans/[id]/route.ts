// ============================================================
// PATCH /api/platform/plans/[id]   — edit a plan, or switch it off
// (is_active: false). Plans are never deleted: clients on a switched-off
// plan keep it until its period ends, and it is not renewed.
// New prices apply from the next charge. Platform admins only.
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { requirePlatformAdmin } from '@/lib/platform/admin'
import { isUuid, parsePlanInput } from '@/lib/billing/validate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId, admin } = await requirePlatformAdmin()
    const limit = await checkRateLimit(`platform:billing:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: t('billing.invalidPlan') }, { status: 404 })

    const parsed = parsePlanInput(await request.json().catch(() => null), true)
    if (!parsed.ok) {
      return NextResponse.json({ error: t(`billing.${parsed.error}`) }, { status: 400 })
    }
    const { data, error } = await admin
      .from('billing_plans')
      .update({ ...parsed.value, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .maybeSingle()
    if (error) {
      console.error('[PATCH /api/platform/plans/[id]] update error:', error)
      return NextResponse.json({ error: t('billing.updateFailed') }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: t('billing.invalidPlan') }, { status: 404 })
    return NextResponse.json({ plan: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
