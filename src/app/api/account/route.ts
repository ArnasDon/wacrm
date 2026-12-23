import { NextResponse } from 'next/server';

import {
  requireRole,
  getCurrentAccount,
  toErrorResponse,
} from '@/lib/auth/account';
import { updateAccountSettings } from '@/lib/db/repositories/account.repo';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    return NextResponse.json({
      account: ctx.account,
      role: ctx.role,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

const MAX_NAME_LEN = 80;

export async function PATCH(request: Request) {
  try {
    const ctx = await requireRole('admin');

    const limit = checkRateLimit(
      `admin:rename:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as
      | { name?: unknown }
      | null;
    const rawName = body?.name;

    if (typeof rawName !== 'string') {
      return NextResponse.json(
        { error: t('account.nameMustBeString') },
        { status: 400 },
      );
    }

    const name = rawName.trim();
    if (name.length === 0) {
      return NextResponse.json(
        { error: t('account.nameEmpty') },
        { status: 400 },
      );
    }
    if (name.length > MAX_NAME_LEN) {
      return NextResponse.json(
        { error: t('account.nameTooLong', { max: MAX_NAME_LEN }) },
        { status: 400 },
      );
    }

    const updated = await updateAccountSettings(ctx.accountId, { name });
    if (!updated) {
      return NextResponse.json(
        { error: t('account.updateFailed') },
        { status: 500 },
      );
    }

    return NextResponse.json({ account: { id: updated.id, name: updated.name } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
