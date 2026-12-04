// ============================================================
// GET /api/platform/overview?days=30
//
// Headline numbers and daily series for the admin dashboard
// (platform_overview(), migration 064). Platform admins only.
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { parseOverviewDays, requirePlatformAdmin } from '@/lib/platform/admin'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function GET(request: Request) {
  try {
    const { admin } = await requirePlatformAdmin()
    const days = parseOverviewDays(new URL(request.url).searchParams.get('days'))

    const { data, error } = await admin.rpc('platform_overview', { p_days: days })
    if (error) {
      console.error('[GET /api/platform/overview] rpc error:', error)
      return NextResponse.json({ error: t('platform.listFailed') }, { status: 500 })
    }
    return NextResponse.json({ overview: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
