import { NextResponse } from 'next/server';

import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import {
  createApiKey,
  listApiKeys,
} from '@/lib/db/repositories/platform.repo';
import { generateApiKey } from '@/lib/api-keys/keys';
import { normalizeScopes } from '@/lib/api-keys/scopes';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

const MAX_NAME_LEN = 80;
const MAX_EXPIRY_DAYS = 365;

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const keys = await listApiKeys(ctx.accountId);
    return NextResponse.json({ keys });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');

    const limit = checkRateLimit(
      `admin:apiKeyCreate:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as {
      name?: unknown;
      scopes?: unknown;
      expiresInDays?: unknown;
    } | null;

    const rawName = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!rawName) {
      return NextResponse.json(
        { error: t('account.apiKeys.nameRequired') },
        { status: 400 },
      );
    }
    if (rawName.length > MAX_NAME_LEN) {
      return NextResponse.json(
        { error: t('account.apiKeys.nameTooLong', { max: MAX_NAME_LEN }) },
        { status: 400 },
      );
    }

    const scopes = normalizeScopes(body?.scopes ?? []);
    if (scopes === null) {
      return NextResponse.json(
        { error: t('account.apiKeys.scopesInvalid') },
        { status: 400 },
      );
    }

    let expiresAt: Date | null = null;
    const rawExpiry = body?.expiresInDays;
    if (typeof rawExpiry === 'number' && Number.isFinite(rawExpiry) && rawExpiry > 0) {
      const days = Math.min(Math.floor(rawExpiry), MAX_EXPIRY_DAYS);
      expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    }

    const { plaintext, hash, prefix } = generateApiKey();
    const key = await createApiKey(ctx.accountId, ctx.userId, {
      name: rawName,
      keyPrefix: prefix,
      keyHash: hash,
      scopes,
      expiresAt,
    });

    return NextResponse.json({ key, plaintext }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
