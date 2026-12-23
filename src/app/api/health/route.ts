import { NextResponse, connection } from 'next/server';
import { probeMongoDatabase } from '@/lib/db/repositories/platform.repo';
import {
  DATABASE_PROBE_CACHE_MS,
  DATABASE_PROBE_TIMEOUT_MS,
  buildHealthReport,
  cacheProbe,
} from '@/lib/health/report';
import { version } from '../../../../package.json';

const checkDatabase = cacheProbe(
  () => probeMongoDatabase(DATABASE_PROBE_TIMEOUT_MS),
  DATABASE_PROBE_CACHE_MS,
);

export async function GET() {
  await connection();
  const report = buildHealthReport(version, await checkDatabase());
  return NextResponse.json(report, {
    status: report.status === 'ok' ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}
