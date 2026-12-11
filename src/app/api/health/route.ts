import { NextResponse, connection } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  DATABASE_PROBE_CACHE_MS,
  buildHealthReport,
  cacheProbe,
  probeDatabase,
} from '@/lib/health/report'
import { version } from '../../../../package.json'

const checkDatabase = cacheProbe(
  () => probeDatabase(supabaseAdmin),
  DATABASE_PROBE_CACHE_MS,
)

export async function GET() {
  await connection()
  const report = buildHealthReport(version, await checkDatabase())
  return NextResponse.json(report, {
    status: report.status === 'ok' ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  })
}
