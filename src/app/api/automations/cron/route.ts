import { timingSafeEqual } from 'node:crypto'
import { and, asc, eq, lte } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { automation_pending_executions as pending } from '@/db/schema'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { withDb } from '@/lib/db'
import { resumePendingExecution } from '@/lib/automations/engine'
import type { AutomationContext } from '@/lib/automations/engine'

/**
 * Drain due `automation_pending_executions` rows. Meant to be hit
 * on a schedule (Vercel Cron / external pinger) — requires a shared
 * secret via the `x-cron-secret` header to match
 * `AUTOMATION_CRON_SECRET`.
 *
 * The claim step (status = 'running') serves as a simple lock so
 * overlapping invocations don't double-process rows. Best-effort
 * only; expensive SELECT ... FOR UPDATE is avoided in favor of a
 * two-step UPDATE-by-id.
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  const supplied = request.headers.get('x-cron-secret') ?? ''
  const suppliedBuf = Buffer.from(supplied)
  const expectedBuf = Buffer.from(expected)
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const due = await withDb((db) =>
    db
      .select()
      .from(pending)
      .where(
        and(
          eq(pending.status, 'pending'),
          lte(pending.run_at, new Date().toISOString())
        )
      )
      .orderBy(asc(pending.run_at))
      .limit(50)
  ).catch((err: Error) => err)

  if (due instanceof Error) {
    return NextResponse.json({ error: due.message }, { status: 500 })
  }
  if (due.length === 0) return NextResponse.json({ processed: 0 })

  const admin = supabaseAdmin()
  let processed = 0
  for (const row of due) {
    const { data: claim } = await admin
      .from('automation_pending_executions')
      .update({ status: 'running' })
      .eq('id', row.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle()
    if (!claim) continue

    await resumePendingExecution({
      id: row.id,
      automation_id: row.automation_id,
      // account_id is NOT NULL on automation_pending_executions
      // post-017; the engine uses it for tenant-scoped lookups.
      account_id: row.account_id,
      user_id: row.user_id,
      contact_id: row.contact_id,
      log_id: row.log_id,
      parent_step_id: row.parent_step_id,
      branch: row.branch as 'yes' | 'no' | null,
      next_step_position: row.next_step_position,
      context: (row.context as AutomationContext) ?? {},
    })
    processed++
  }

  return NextResponse.json({ processed })
}
