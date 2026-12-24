import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { listDuePendingExecutions } from '@/lib/db/repositories/automation.repo';
import {
  claimPendingExecution,
  expireAwaitingReplies,
  requeueStalledExecutions,
  resumePendingExecution,
  type AutomationContext,
} from '@/lib/automations/engine';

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

  const expired = await expireAwaitingReplies();
  const requeued = await requeueStalledExecutions();
  const due = await listDuePendingExecutions(new Date(), 50);

  if (due.length === 0) {
    return NextResponse.json({ processed: 0, expired, requeued });
  }

  let processed = 0;
  for (const row of due) {
    if (!(await claimPendingExecution(row._id))) continue;

    await resumePendingExecution({
      id: row._id,
      automation_id: row.automationId,
      account_id: row.accountId,
      user_id: row.userId,
      contact_id: row.contactId ?? null,
      log_id: row.logId ?? null,
      parent_step_id: row.parentStepId ?? null,
      branch: row.branch ?? null,
      next_step_position: row.nextStepPosition,
      parked_step_id: row.parkedStepId ?? null,
      context: (row.context as AutomationContext) ?? {},
    });
    processed++;
  }

  return NextResponse.json({ processed, expired, requeued });
}
