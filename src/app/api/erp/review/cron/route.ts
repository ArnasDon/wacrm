// ============================================================
// GET /api/erp/review/cron — send the review requests that are due.
//
// `order.delivered` queues a row in `erp_review_queue` due a few
// days out (Settings -> Messages). This drains it.
//
// Nothing in this app is scheduled, so an external scheduler has to
// call this — Hostinger's Cron Jobs, or any pinger — with the shared
// secret in `x-cron-secret`. It reuses AUTOMATION_CRON_SECRET rather
// than inventing a second one, so an operator who already schedules
// the automation and flow crons adds one URL, not one more secret.
// Returns 503 until that variable is set, like the other two.
//
// Since Dec 2026 the CRM also sends due requests itself during shop
// hours (src/lib/erp/review-drain.ts), because the outside schedule
// stopped firing unnoticed. This route stays as a manual / backup
// trigger; running it as well is harmless — a row is claimed before
// it is sent, so two overlapping runs cannot send twice.
// ============================================================

import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { drainReviewQueue } from '@/lib/erp/review-drain';

export const maxDuration = 300;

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

  return NextResponse.json(await drainReviewQueue());
}
