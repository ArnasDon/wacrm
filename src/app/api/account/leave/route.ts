import { NextResponse } from 'next/server';

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { leaveAccount } from '@/lib/db/repositories/account.repo';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

export async function POST() {
  try {
    const ctx = await getCurrentAccount();

    const limit = checkRateLimit(
      `account:leave:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    if (ctx.role === 'owner') {
      return NextResponse.json(
        { error: t('account.leave.ownerCannotLeave') },
        { status: 400 },
      );
    }

    const newPersonalAccountId = await leaveAccount(ctx.userId);
    return NextResponse.json({ ok: true, newPersonalAccountId });
  } catch (err) {
    return toErrorResponse(err);
  }
}
