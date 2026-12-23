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
const CURRENCY_RE = /^[A-Z]{3}$/;

export async function PATCH(request: Request) {
  try {
    const ctx = await requireRole('admin');

    const limit = checkRateLimit(
      `admin:rename:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as {
      name?: unknown;
      default_currency?: unknown;
      reply_target_minutes?: unknown;
    } | null;

    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const patch: {
      name?: string;
      defaultCurrency?: string;
      replyTargetMinutes?: number;
    } = {};

    if ('name' in body) {
      if (typeof body.name !== 'string') {
        return NextResponse.json({ error: t('account.nameMustBeString') }, { status: 400 });
      }
      const name = body.name.trim();
      if (name.length === 0) {
        return NextResponse.json({ error: t('account.nameEmpty') }, { status: 400 });
      }
      if (name.length > MAX_NAME_LEN) {
        return NextResponse.json(
          { error: t('account.nameTooLong', { max: MAX_NAME_LEN }) },
          { status: 400 },
        );
      }
      patch.name = name;
    }

    if ('default_currency' in body) {
      if (typeof body.default_currency !== 'string' || !CURRENCY_RE.test(body.default_currency)) {
        return NextResponse.json({ error: 'Invalid currency code' }, { status: 400 });
      }
      patch.defaultCurrency = body.default_currency;
    }

    if ('reply_target_minutes' in body) {
      const mins = body.reply_target_minutes;
      if (
        typeof mins !== 'number' ||
        !Number.isInteger(mins) ||
        mins < 1 ||
        mins > 1440
      ) {
        return NextResponse.json(
          { error: 'reply_target_minutes must be an integer between 1 and 1440' },
          { status: 400 },
        );
      }
      patch.replyTargetMinutes = mins;
    }

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: 'No updatable fields provided' }, { status: 400 });
    }

    const updated = await updateAccountSettings(ctx.accountId, patch);
    if (!updated) {
      return NextResponse.json({ error: t('account.updateFailed') }, { status: 500 });
    }

    return NextResponse.json({
      account: {
        id: updated.id,
        name: updated.name,
        default_currency: updated.defaultCurrency,
        reply_target_minutes: updated.replyTargetMinutes,
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
