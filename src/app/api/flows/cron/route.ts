import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  listTimedOutFlowRuns,
  markFlowRunTimedOut,
} from '@/lib/db/repositories/flow.repo';
import { checkRunTimeout } from '@/lib/flows/timeout';

const TIMEOUT_SWEEP_PAGE_SIZE = 500;
const TIMEOUT_SWEEP_MAX_PAGES = 20;

export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET;
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 });
  }

  const supplied = request.headers.get('x-cron-secret') ?? '';
  const suppliedBuf = Buffer.from(supplied);
  const expectedBuf = Buffer.from(expected);
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const now = new Date();
  let swept = 0;

  for (let page = 0; page < TIMEOUT_SWEEP_MAX_PAGES; page += 1) {
    const rows = await listTimedOutFlowRuns(now, TIMEOUT_SWEEP_PAGE_SIZE);
    let sweptThisPage = 0;
    for (const r of rows) {
      const check = checkRunTimeout(
        r.lastAdvancedAt.toISOString(),
        r.fallbackPolicy,
        now,
      );
      if (!check.timedOut) continue;
      const marked = await markFlowRunTimedOut(
        r.accountId,
        r.id,
        'stale_sweep',
        {
          age_hours: Math.round(check.ageHours * 10) / 10,
          policy_hours: check.policyHours,
        },
        now,
      );
      if (marked) sweptThisPage += 1;
    }
    swept += sweptThisPage
    if (rows.length < TIMEOUT_SWEEP_PAGE_SIZE || sweptThisPage === 0) break;
  }

  return NextResponse.json({ swept });
}
