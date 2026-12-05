// ============================================================
// /api/platform/promos        Platform admins only (migration 065).
//
//   GET  — every promo code, newest first.
//   POST — create one { code, percent_off, duration, duration_periods?,
//          description?, plan_ids?, max_redemptions?, expires_at? }.
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { requirePlatformAdmin } from '@/lib/platform/admin'
import { parsePromoInput } from '@/lib/billing/validate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function GET() {
  try {
    const { admin } = await requirePlatformAdmin()
    const { data, error } = await admin
      .from('promo_codes')
      .select('*')
      .order('created_at', { ascending: false })
    if (error) {
      console.error('[GET /api/platform/promos]', error)
      return NextResponse.json({ error: t('billing.loadFailed') }, { status: 500 })
    }
    return NextResponse.json({ promos: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { userId, admin } = await requirePlatformAdmin()
    const limit = await checkRateLimit(`platform:billing:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const parsed = parsePromoInput(await request.json().catch(() => null), false)
    if (!parsed.ok) {
      return NextResponse.json({ error: t(`billing.${parsed.error}`) }, { status: 400 })
    }
    const { data, error } = await admin
      .from('promo_codes')
      .insert({ ...parsed.value, created_by: userId })
      .select('*')
      .single()
    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: t('billing.promoCodeTaken') }, { status: 409 })
      }
      console.error('[POST /api/platform/promos] insert error:', error)
      return NextResponse.json({ error: t('billing.updateFailed') }, { status: 500 })
    }
    return NextResponse.json({ promo: data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
