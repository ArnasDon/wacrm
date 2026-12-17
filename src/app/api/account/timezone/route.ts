// PUT /api/account/timezone — the business's time zone. Admin+.
//
// `accounts.timezone` (migration 080) has no UPDATE grant for `authenticated`:
// this route, gated by role and writing with the service client, is the only
// way to change it. It decides where a day starts in every report, the hours
// on screen and the hours automations compare against.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { isTimeZone } from '@/lib/i18n/time-zone'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/supabase/admin'

export async function PUT(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const limit = checkRateLimit(`admin:timezone:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as { timezone?: unknown } | null
    const timezone = body?.timezone
    // Offsets such as "+05:00" are valid for Intl, but the database wants names.
    if (!isTimeZone(timezone) || !/^[A-Za-z]/.test(timezone)) {
      return NextResponse.json({ error: "'timezone' must be an IANA time zone" }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin(ctx.userId)
      .from('accounts')
      .update({ timezone })
      .eq('id', ctx.accountId)
      .select('timezone')
      .single()
    if (error) {
      // The database keeps its own list of zones (check_account_timezone).
      if (error.code === '22023') {
        return NextResponse.json({ error: "'timezone' must be an IANA time zone" }, { status: 400 })
      }
      console.error('[PUT /api/account/timezone] update error:', error.code)
      return NextResponse.json({ error: 'Failed to save the time zone' }, { status: 500 })
    }
    return NextResponse.json(data)
  } catch (err) {
    return toErrorResponse(err)
  }
}
