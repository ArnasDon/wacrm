// ============================================================
// PUT /api/billing/phone   { phone: "+919876543210" }
//
// The WhatsApp number renewal reminders and pay links are sent to
// (accounts.billing_phone, migration 066). Owners and admins only.
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { requireBillingActor } from '@/lib/billing/actor'
import { parsePhoneBody } from '@/lib/billing/validate'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function PUT(request: Request) {
  try {
    const { accountId, db } = await requireBillingActor('admin')
    const parsed = parsePhoneBody(await request.json().catch(() => null))
    if (!parsed.ok) {
      return NextResponse.json({ error: t(`billing.${parsed.error}`) }, { status: 400 })
    }
    const { error } = await db.from('accounts').update({ billing_phone: parsed.value }).eq('id', accountId)
    if (error) {
      console.error('[PUT /api/billing/phone]', error)
      return NextResponse.json({ error: t('billing.updateFailed') }, { status: 500 })
    }
    return NextResponse.json({ phone: parsed.value })
  } catch (err) {
    return toErrorResponse(err)
  }
}
