// ============================================================
// PATCH /api/platform/promos/[id]   — edit a promo code, or switch it
// off (is_active: false). The code, percentage and duration are fixed
// once created; codes are never deleted, so past redemptions keep
// their history. Platform admins only (migration 065).
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { requirePlatformAdmin } from '@/lib/platform/admin'
import { isUuid, parsePromoInput } from '@/lib/billing/validate'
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
    if (!isUuid(id)) return NextResponse.json({ error: t('billing.promoNotFound') }, { status: 404 })

    const parsed = parsePromoInput(await request.json().catch(() => null), true)
    if (!parsed.ok) {
      return NextResponse.json({ error: t(`billing.${parsed.error}`) }, { status: 400 })
    }
    const { data, error } = await admin
      .from('promo_codes')
      .update({ ...parsed.value, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .maybeSingle()
    if (error) {
      console.error('[PATCH /api/platform/promos/[id]] update error:', error)
      return NextResponse.json({ error: t('billing.updateFailed') }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: t('billing.promoNotFound') }, { status: 404 })
    return NextResponse.json({ promo: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
