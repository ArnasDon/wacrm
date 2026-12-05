// ============================================================
// GET /api/billing/me — the caller's workspace billing: plan, period,
// grace, wallet, plans on sale, payment history, whether it must pay
// before using the CRM. Works while billing has suspended the
// workspace, so its members can see why and pay (migration 066).
// ============================================================

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { requireBillingActor } from '@/lib/billing/actor'
import { loadBillingState } from '@/lib/billing/state'

export async function GET() {
  try {
    const actor = await requireBillingActor()
    const state = await loadBillingState(actor)
    return NextResponse.json(state, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return toErrorResponse(err)
  }
}
