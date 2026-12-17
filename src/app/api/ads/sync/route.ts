// ============================================================
// /api/ads/sync
//
//   POST — "Sync now" button in Settings. Admin+, syncs only the
//          caller's own account.
//   GET  — scheduled sync across every connected account. Meant to be
//          hit on a schedule (docs/operations/tareas-programadas.md)
//          and gated by the secret every scheduled route shares.
//          Answers 500 if any ad account failed.
// ============================================================

import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { withCron } from '@/lib/observability/cron'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { syncAllAdAccounts } from '@/lib/ads/sync'

export async function POST() {
  try {
    const ctx = await requireRole('owner')

    const limit = checkRateLimit(`admin:adsSyncNow:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const results = await syncAllAdAccounts(supabaseAdmin(), ctx.accountId)
    return NextResponse.json({ results })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export const GET = withCron('ads-sync', async () => {
  const results = await syncAllAdAccounts(supabaseAdmin())
  const failed = results.filter((result) => result.error).length
  return { processed: results.length - failed, failed, results }
})
