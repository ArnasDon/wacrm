// ============================================================
// POST /api/billing/checkout/verify
//
// The browser checkout finished. Live Razorpay sends
//   { payment_id, razorpay_order_id, razorpay_payment_id, razorpay_signature }
// and the signature is checked with the key secret. In dummy mode the
// test dialog sends { payment_id, simulate: 'success' | 'failure' }.
// On success the plan starts or is extended (billing_complete_payment(),
// migration 066) and any billing suspension is lifted.
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { requireBillingActor } from '@/lib/billing/actor'
import { isUuid } from '@/lib/billing/validate'
import { paymentsMode, verifySignature } from '@/lib/payments/razorpay'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function POST(request: Request) {
  try {
    const { accountId, db } = await requireBillingActor('admin')
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    if (!isUuid(body.payment_id)) {
      return NextResponse.json({ error: t('billing.invalidBody') }, { status: 400 })
    }

    const { data: payment, error } = await db
      .from('payments')
      .select('id, account_id, status, provider_order_id')
      .eq('id', body.payment_id)
      .maybeSingle()
    if (error) {
      console.error('[verify] lookup failed:', error.message)
      return NextResponse.json({ error: t('billing.updateFailed') }, { status: 500 })
    }
    if (!payment || payment.account_id !== accountId) {
      return NextResponse.json({ error: t('billing.paymentNotFound') }, { status: 404 })
    }
    if (payment.status === 'paid') return NextResponse.json({ status: 'paid' })
    if (payment.status !== 'created') {
      return NextResponse.json({ error: t('billing.paymentFailed') }, { status: 409 })
    }

    const mode = paymentsMode()
    let providerPaymentId: string
    if (mode === 'dummy') {
      if (body.simulate !== 'success') {
        await db.from('payments').update({ status: 'failed' }).eq('id', payment.id)
        return NextResponse.json({ status: 'failed' })
      }
      providerPaymentId = `pay_dummy_${Date.now()}`
    } else if (mode === 'live') {
      const orderId = String(body.razorpay_order_id ?? '')
      providerPaymentId = String(body.razorpay_payment_id ?? '')
      const ok =
        orderId === payment.provider_order_id &&
        verifySignature(orderId, providerPaymentId, String(body.razorpay_signature ?? ''))
      if (!ok) {
        console.warn('[verify] bad signature for payment', payment.id)
        return NextResponse.json({ error: t('billing.paymentFailed') }, { status: 400 })
      }
    } else {
      return NextResponse.json({ error: t('billing.paymentsOff') }, { status: 503 })
    }

    const { data, error: rpcErr } = await db.rpc('billing_complete_payment', {
      p_payment_id: payment.id,
      p_provider_payment_id: providerPaymentId,
    })
    const result = (data ?? {}) as { ok?: boolean; period_end?: string }
    if (rpcErr || !result.ok) {
      console.error('[verify] completion failed:', rpcErr ?? result)
      return NextResponse.json({ error: t('billing.updateFailed') }, { status: 500 })
    }
    return NextResponse.json({ status: 'paid', period_end: result.period_end ?? null })
  } catch (err) {
    return toErrorResponse(err)
  }
}
