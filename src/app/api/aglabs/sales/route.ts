// AG LABS: the commercial briefing (#47). Read-only facts for the Início
// and the assistant screen; any member of the account may read them.
import { NextResponse } from 'next/server'
import { ForbiddenError, UnauthorizedError, requireRole, toErrorResponse } from '@/lib/auth/account'
import { loadInsights } from '@/aglabs/sales/load'

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const insights = await loadInsights(supabase, accountId)
    return NextResponse.json(insights, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) return toErrorResponse(err)
    console.error('[aglabs/sales] failed', err)
    return NextResponse.json({ error: 'insights_failed' }, { status: 500 })
  }
}
