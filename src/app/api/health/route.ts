import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

// Public uptime check for monitors (UptimeRobot, cron-job.org, Better
// Stack). Answers 200 when the app can query the database, 503 when it
// can't. Reveals nothing about configuration beyond up/down and the
// deployed commit.

export const dynamic = 'force-dynamic'

const TIMEOUT_MS = 5_000

export async function GET() {
  const commit = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    return NextResponse.json({ ok: false, db: 'error', commit }, { status: 503 })
  }

  const started = Date.now()
  try {
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
    const { error } = await db
      .from('accounts')
      .select('id', { head: true })
      .limit(1)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS))
    if (error) throw error
    return NextResponse.json({ ok: true, db: 'ok', db_ms: Date.now() - started, commit })
  } catch (error) {
    console.error('[health] database check failed:', error instanceof Error ? error.message : error)
    return NextResponse.json({ ok: false, db: 'error', commit }, { status: 503 })
  }
}
