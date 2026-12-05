// ============================================================
// PATCH /api/platform/accounts/[id]/billing   { currency?: 'INR'|'USD', auto_renew?: boolean }
//
// A client's billing settings (migration 064). The wallet currency can
// only change while the balance is zero: amounts are never converted.
// Platform admins only.
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { requirePlatformAdmin } from '@/lib/platform/admin'
import { isUuid, parseBillingSettings } from '@/lib/billing/validate'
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
    if (!isUuid(id)) return NextResponse.json({ error: t('platform.notFound') }, { status: 404 })

    const parsed = parseBillingSettings(await request.json().catch(() => null))
    if (!parsed.ok) {
      return NextResponse.json({ error: t(`billing.${parsed.error}`) }, { status: 400 })
    }

    const { data: account } = await admin.from('accounts').select('id').eq('id', id).maybeSingle()
    if (!account) return NextResponse.json({ error: t('platform.notFound') }, { status: 404 })

    const { data: current } = await admin
      .from('account_billing')
      .select('currency, wallet_balance')
      .eq('account_id', id)
      .maybeSingle()
    if (
      parsed.value.currency &&
      current &&
      current.currency !== parsed.value.currency &&
      Number(current.wallet_balance) !== 0
    ) {
      return NextResponse.json({ error: t('billing.currencyLocked') }, { status: 409 })
    }

    const { error } = await admin
      .from('account_billing')
      .upsert(
        { account_id: id, ...parsed.value, updated_at: new Date().toISOString() },
        { onConflict: 'account_id' },
      )
    if (error) {
      console.error('[PATCH /api/platform/accounts/[id]/billing] upsert error:', error)
      return NextResponse.json({ error: t('billing.updateFailed') }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
