import { NextResponse } from 'next/server'
import {
  readSummaryRun,
  startSummaryRun,
  stopSummaryRun,
  SUMMARY_RUN_PERIODS,
  type SummaryRunPeriod,
} from '@/lib/ai/summary-run'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { log } from '@/lib/observability/log'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/supabase/admin'

// «Generar notas» (admin+): it spends the company's AI account. The company is
// always the one of the session; the request only chooses the period.

const NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } }

const isPeriod = (value: unknown): value is SummaryRunPeriod =>
  SUMMARY_RUN_PERIODS.includes(value as SummaryRunPeriod)

const badPeriod = () =>
  NextResponse.json({ error: 'days must be 30, 90 or all the chats' }, { status: 400 })

async function limited(scope: string) {
  const { accountId, userId } = await requireRole('admin')
  const limit = checkRateLimit(`ai-summary-run:${scope}:${userId}`, RATE_LIMITS.adminAction)
  return { accountId, userId, refused: limit.success ? null : rateLimitResponse(limit) }
}

/** GET ?days=30|90|all: what is missing and how the last request is going. */
export async function GET(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const asked = new URL(request.url).searchParams.get('days') ?? '30'
    const days = asked === 'all' ? null : Number(asked)
    if (!isPeriod(days)) return badPeriod()
    return NextResponse.json(await readSummaryRun(supabaseAdmin(), accountId, days), NO_STORE)
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** POST { days: 30 | 90 | null }. Twice in a row is the same request. */
export async function POST(request: Request) {
  try {
    const { accountId, userId, refused } = await limited('start')
    if (refused) return refused
    const body = await request.json().catch(() => null)
    const days = body?.days
    if (!isPeriod(days)) return badPeriod()
    const db = supabaseAdmin()
    if (!await startSummaryRun(db, accountId, days)) {
      return NextResponse.json({ error: 'The AI is off or has no usable key', code: 'ai_not_ready' }, { status: 409 })
    }
    const status = await readSummaryRun(db, accountId, days)
    log.event('ai.notes_requested', { accountId, userId, rows: status.run?.pending ?? 0 })
    return NextResponse.json(status, NO_STORE)
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** DELETE: take out of the queue what has not started. */
export async function DELETE() {
  try {
    const { accountId, refused } = await limited('stop')
    if (refused) return refused
    const db = supabaseAdmin()
    await stopSummaryRun(db, accountId)
    return NextResponse.json(await readSummaryRun(db, accountId, 30), NO_STORE)
  } catch (err) {
    return toErrorResponse(err)
  }
}
