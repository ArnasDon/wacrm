// ============================================================
// POST /api/billing/quote   { plan_id, period, code? }
//
// What paying for a plan and period costs the caller's workspace now,
// with a promo code applied (billing_quote(), migration 066). A refusal
// (bad code, renewal window not open yet, ...) answers 200 with
// ok: false and a translated `error`, so the form can show it inline.
// Owners and admins only; rate-limited so codes can't be guessed.
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { requireBillingActor } from '@/lib/billing/actor'
import { normalizeQuote, quoteErrorKey } from '@/lib/billing/quote'
import { parseCheckoutBody } from '@/lib/billing/validate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function POST(request: Request) {
  try {
    const { userId, accountId, db } = await requireBillingActor('admin')
    const parsed = parseCheckoutBody(await request.json().catch(() => null))
    if (!parsed.ok) {
      return NextResponse.json({ error: t(`billing.${parsed.error}`) }, { status: 400 })
    }
    if (parsed.value.code) {
      const limit = await checkRateLimit(`billing:promo:${userId}`, RATE_LIMITS.promoCode)
      if (!limit.success) return rateLimitResponse(limit)
    }

    const { data, error } = await db.rpc('billing_quote', {
      p_account_id: accountId,
      p_plan_id: parsed.value.planId,
      p_period: parsed.value.period,
      p_code: parsed.value.code,
    })
    if (error) {
      console.error('[POST /api/billing/quote] rpc error:', error)
      return NextResponse.json({ error: t('billing.loadFailed') }, { status: 500 })
    }
    const quote = normalizeQuote(data)
    if (!quote.ok) return NextResponse.json({ quote, error: t(`billing.${quoteErrorKey(quote.reason)}`) })
    return NextResponse.json({ quote })
  } catch (err) {
    return toErrorResponse(err)
  }
}
