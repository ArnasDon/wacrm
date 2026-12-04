// ============================================================
// GET /api/platform/accounts?search=&page=
//
// Every client account on this deployment, newest first, for the
// platform admin page. Platform admins only (migration 063).
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import {
  parseListQuery,
  PLATFORM_PAGE_SIZE,
  requirePlatformAdmin,
  type PlatformAccountRow,
} from '@/lib/platform/admin'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

type RpcRow = Omit<
  PlatformAccountRow,
  'member_count' | 'contact_count' | 'conversation_count' | 'wallet_balance'
> & {
  member_count: number | string
  contact_count: number | string
  conversation_count: number | string
  wallet_balance: number | string
  total_count: number | string
}

export async function GET(request: Request) {
  try {
    const { admin } = await requirePlatformAdmin()
    const { search, page } = parseListQuery(new URL(request.url))

    const { data, error } = await admin.rpc('platform_list_accounts', {
      p_search: search,
      p_limit: PLATFORM_PAGE_SIZE,
      p_offset: (page - 1) * PLATFORM_PAGE_SIZE,
    })
    if (error) {
      console.error('[GET /api/platform/accounts] rpc error:', error)
      return NextResponse.json({ error: t('platform.listFailed') }, { status: 500 })
    }

    const rows = (data ?? []) as RpcRow[]
    const total = rows.length > 0 ? Number(rows[0].total_count) : 0
    const accounts: PlatformAccountRow[] = rows.map((row) => {
      const { total_count, ...rest } = row
      void total_count
      return {
        ...rest,
        member_count: Number(row.member_count),
        contact_count: Number(row.contact_count),
        conversation_count: Number(row.conversation_count),
        wallet_balance: Number(row.wallet_balance) || 0,
      }
    })

    return NextResponse.json({ accounts, total, page, pageSize: PLATFORM_PAGE_SIZE })
  } catch (err) {
    return toErrorResponse(err)
  }
}
