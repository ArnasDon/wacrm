// ============================================================
// POST /api/platform/accounts/[id]/wallet
//   { kind: 'topup' | 'deduction', amount: number, note?: string }
//
// Credit or debit a client's wallet by hand (migration 064). A
// deduction needs a note and may not take the balance below zero.
// Platform admins only.
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { requirePlatformAdmin } from '@/lib/platform/admin'
import { isUuid, parseWalletAdjustment } from '@/lib/billing/validate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId, admin } = await requirePlatformAdmin()
    const limit = await checkRateLimit(`platform:billing:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: t('platform.notFound') }, { status: 404 })

    const parsed = parseWalletAdjustment(await request.json().catch(() => null))
    if (!parsed.ok) {
      return NextResponse.json({ error: t(`billing.${parsed.error}`) }, { status: 400 })
    }
    const { kind, amount, note } = parsed.value

    const { data: account } = await admin.from('accounts').select('id').eq('id', id).maybeSingle()
    if (!account) return NextResponse.json({ error: t('platform.notFound') }, { status: 404 })

    const { data, error } = await admin.rpc('billing_wallet_apply', {
      p_account_id: id,
      p_amount: kind === 'topup' ? amount : -amount,
      p_kind: kind,
      p_description: note ?? (kind === 'topup' ? 'Wallet top-up' : 'Manual deduction'),
      p_reference: null,
      p_created_by: userId,
      p_allow_negative: false,
      p_reverses: null,
    })
    if (error) {
      console.error('[POST /api/platform/accounts/[id]/wallet] rpc error:', error)
      return NextResponse.json({ error: t('billing.updateFailed') }, { status: 500 })
    }
    const row = Array.isArray(data) ? data[0] : data
    if (!row?.ok) {
      return NextResponse.json({ error: t('billing.insufficientBalance') }, { status: 409 })
    }
    return NextResponse.json({ balance: Number(row.balance), transaction_id: row.transaction_id })
  } catch (err) {
    return toErrorResponse(err)
  }
}
