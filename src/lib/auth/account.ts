import { headers } from 'next/headers';
import { NextResponse } from 'next/server';

import { getSessionFromHeaders } from '@/lib/auth/auth';
import {
  ensurePersonalAccountForUser,
  getAccountContextByUserId,
} from '@/lib/db/repositories/account.repo';
import { AccountRepoError } from '@/lib/db/repositories/account-errors';
import { hasMinRole, type AccountRole } from './roles';
import { getT } from '@/lib/i18n/translate';

const t = getT('LibErrors.auth');

export class UnauthorizedError extends Error {
  readonly status = 401 as const;
  constructor(message = t('unauthorized')) {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends Error {
  readonly status = 403 as const;
  constructor(message = t('forbidden')) {
    super(message);
    this.name = 'ForbiddenError';
  }
}

export function toErrorResponse(err: unknown): NextResponse {
  if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (err instanceof AccountRepoError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  console.error('[toErrorResponse] uncategorized error:', err);
  return NextResponse.json({ error: t('internal') }, { status: 500 });
}

export interface AccountContext {
  userId: string;
  accountId: string;
  role: AccountRole;
  account: { id: string; name: string };
}

/**
 * Resolve caller's verified Better Auth session + MongoDB profile/account context.
 * Self-heals if a previous signup attempt crashed before creating account/profile.
 */
export async function getCurrentAccount(): Promise<AccountContext> {
  const reqHeaders = await headers();
  const session = await getSessionFromHeaders(reqHeaders);
  if (!session) {
    throw new UnauthorizedError();
  }

  let ctx = await getAccountContextByUserId(session.user.id);
  if (!ctx) {
    await ensurePersonalAccountForUser({
      userId: session.user.id,
      email: session.user.email,
      fullName: session.user.name,
    });
    ctx = await getAccountContextByUserId(session.user.id);
  }
  if (!ctx) {
    throw new ForbiddenError(t('notLinked'));
  }

  return {
    userId: ctx.userId,
    accountId: ctx.accountId,
    role: ctx.role,
    account: ctx.account,
  };
}

export async function requireRole(min: AccountRole): Promise<AccountContext> {
  const ctx = await getCurrentAccount();
  if (!hasMinRole(ctx.role, min)) {
    throw new ForbiddenError(
      t('requiresRole', { min: t(`roleNames.${min}`) }),
    );
  }
  return ctx;
}
