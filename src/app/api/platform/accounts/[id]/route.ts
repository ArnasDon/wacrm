// ============================================================
// /api/platform/accounts/[id]        Platform admins only.
//
//   GET   — everything about one client: account, owner, team,
//           WhatsApp, usage counts, billing and the latest wallet
//           transactions (platform_account_detail(), migration 064).
//   PATCH — { suspended: boolean, reason?: string }: suspend or
//           reinstate (migration 063). A platform admin cannot suspend
//           the account they belong to, so they can never lock
//           themselves out.
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { parseSuspendBody, requirePlatformAdmin } from '@/lib/platform/admin'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const RECENT_TRANSACTIONS = 50

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { admin } = await requirePlatformAdmin()
    const { id } = await params
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ error: t('platform.notFound') }, { status: 404 })
    }

    const [detail, txns, pays] = await Promise.all([
      admin.rpc('platform_account_detail', { p_account_id: id }),
      admin
        .from('wallet_transactions')
        .select('id, created_at, kind, amount, balance_after, currency, description, reference')
        .eq('account_id', id)
        .order('created_at', { ascending: false })
        .limit(RECENT_TRANSACTIONS),
      // Gateway payments (066); empty before that migration.
      admin
        .from('payments')
        .select(
          'id, purpose, plan_name, billing_period, currency, price, discount, amount, promo_code, percent_off, provider, status, created_at, paid_at',
        )
        .eq('account_id', id)
        .order('created_at', { ascending: false })
        .limit(RECENT_TRANSACTIONS),
    ])
    if (detail.error || txns.error) {
      console.error('[GET /api/platform/accounts/[id]]', detail.error ?? txns.error)
      return NextResponse.json({ error: t('platform.listFailed') }, { status: 500 })
    }
    if (!detail.data) {
      return NextResponse.json({ error: t('platform.notFound') }, { status: 404 })
    }
    const d = detail.data as { billing?: { wallet_balance?: unknown } }
    const billing = d.billing
      ? { ...d.billing, wallet_balance: Number(d.billing.wallet_balance) || 0 }
      : d.billing
    return NextResponse.json({
      detail: {
        ...d,
        billing,
        transactions: (txns.data ?? []).map((x) => ({
          ...x,
          amount: Number(x.amount),
          balance_after: Number(x.balance_after),
        })),
        payments: (pays.error ? [] : (pays.data ?? [])).map((p) => ({
          ...p,
          price: Number(p.price),
          discount: Number(p.discount),
          amount: Number(p.amount),
        })),
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId, admin } = await requirePlatformAdmin()
    const limit = await checkRateLimit(`platform:suspend:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ error: t('platform.notFound') }, { status: 404 })
    }
    const body = parseSuspendBody(await request.json().catch(() => null))
    if (!body) {
      return NextResponse.json({ error: t('platform.invalidBody') }, { status: 400 })
    }

    if (body.suspended) {
      const { data: own } = await admin
        .from('profiles')
        .select('account_id')
        .eq('user_id', userId)
        .maybeSingle()
      if (own?.account_id === id) {
        return NextResponse.json({ error: t('platform.cannotSuspendSelf') }, { status: 400 })
      }
    }

    const patch = body.suspended
      ? {
          suspended_at: new Date().toISOString(),
          suspended_reason: body.reason,
          suspended_by: userId,
          suspended_for_billing: false,
        }
      : {
          suspended_at: null,
          suspended_reason: null,
          suspended_by: null,
          suspended_for_billing: false,
        }

    const { data, error } = await admin
      .from('accounts')
      .update(patch)
      .eq('id', id)
      .select('id, suspended_at, suspended_reason')
      .maybeSingle()
    if (error) {
      console.error('[PATCH /api/platform/accounts] update error:', error)
      return NextResponse.json({ error: t('platform.updateFailed') }, { status: 500 })
    }
    if (!data) {
      return NextResponse.json({ error: t('platform.notFound') }, { status: 404 })
    }

    console.info(
      `[platform] account ${id} ${body.suspended ? 'suspended' : 'reinstated'} by ${userId}`,
    )
    return NextResponse.json({ account: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
