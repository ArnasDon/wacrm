// ============================================================
// POST /api/billing/checkout   { plan_id, period, code?, phone? }
//
// Start paying for a plan: a first subscription (sign-up, or after a
// plan was removed) or the next cycle (renewal window, grace, expired).
// Creates a payment row (billing_create_payment(), migration 066), then
// a Razorpay order for its amount. A 100% code needs no gateway: the
// plan is active when this returns { status: 'paid' }.
//
// The phone is the WhatsApp number renewal reminders go to; required
// the first time.
//
// Owners and admins only. Works while billing has suspended the
// workspace (paying is how it comes back).
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { requireBillingActor } from '@/lib/billing/actor'
import { normalizeQuote, quoteErrorKey } from '@/lib/billing/quote'
import { parseCheckoutBody } from '@/lib/billing/validate'
import { createOrder, paymentsMode, razorpayKeyId } from '@/lib/payments/razorpay'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function POST(request: Request) {
  try {
    const { userId, accountId, billingPhone, accountName, db } = await requireBillingActor('admin')
    const limit = await checkRateLimit(`billing:promo:${userId}`, RATE_LIMITS.promoCode)
    if (!limit.success) return rateLimitResponse(limit)

    const parsed = parseCheckoutBody(await request.json().catch(() => null))
    if (!parsed.ok) {
      return NextResponse.json({ error: t(`billing.${parsed.error}`) }, { status: 400 })
    }
    const { planId, period, code, phone } = parsed.value

    if (phone && phone !== billingPhone) {
      const { error } = await db.from('accounts').update({ billing_phone: phone }).eq('id', accountId)
      if (error) console.error('[POST /api/billing/checkout] phone save failed:', error.message)
    } else if (!phone && !billingPhone) {
      return NextResponse.json({ error: t('billing.phoneRequired') }, { status: 400 })
    }

    const mode = paymentsMode()
    const { data, error } = await db.rpc('billing_create_payment', {
      p_account_id: accountId,
      p_plan_id: planId,
      p_period: period,
      p_code: code,
      p_user: userId,
      p_provider: 'razorpay',
    })
    if (error) {
      console.error('[POST /api/billing/checkout] rpc error:', error)
      return NextResponse.json({ error: t('billing.updateFailed') }, { status: 500 })
    }
    const raw = (data ?? {}) as Record<string, unknown>
    const quote = normalizeQuote(raw)
    if (!quote.ok) {
      const status = quote.reason === 'renew_not_open' ? 409 : 400
      return NextResponse.json({ quote, error: t(`billing.${quoteErrorKey(quote.reason)}`) }, { status })
    }
    const paymentId = raw.payment_id as string
    if (raw.status === 'paid') {
      return NextResponse.json({ status: 'paid', payment_id: paymentId, quote })
    }

    // A paid checkout needs the gateway.
    if (mode === 'off') {
      await db.from('payments').update({ status: 'failed' }).eq('id', paymentId)
      return NextResponse.json({ error: t('billing.paymentsOff') }, { status: 503 })
    }
    try {
      const order = await createOrder({
        amount: quote.total ?? 0,
        currency: quote.currency ?? 'INR',
        receipt: paymentId,
        notes: { account_id: accountId, payment_id: paymentId },
      })
      await db.from('payments').update({ provider_order_id: order.orderId }).eq('id', paymentId)
      return NextResponse.json({
        status: 'created',
        payment_id: paymentId,
        quote,
        provider: 'razorpay',
        mode,
        order_id: order.orderId,
        amount_minor: order.amountMinor,
        currency: order.currency,
        key_id: razorpayKeyId(),
        business_name: accountName,
      })
    } catch (err) {
      console.error('[POST /api/billing/checkout] order failed:', err)
      await db.from('payments').update({ status: 'failed' }).eq('id', paymentId)
      return NextResponse.json({ error: t('billing.paymentFailed') }, { status: 502 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
