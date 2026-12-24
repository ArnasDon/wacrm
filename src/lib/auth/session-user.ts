import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { getSessionFromHeaders, type SessionUser } from '@/lib/auth/auth';
import { resolveUserAccountId } from '@/lib/db/repositories/account.repo';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

export async function getSessionUser(): Promise<
  | { ok: true; user: SessionUser }
  | { ok: false; response: NextResponse }
> {
  const reqHeaders = await headers();
  const session = await getSessionFromHeaders(reqHeaders);

  if (!session) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: t('common.unauthorized') },
        { status: 401 },
      ),
    };
  }

  return { ok: true, user: session.user };
}

export async function resolveProfileAccountId(
  userId: string,
): Promise<string | null> {
  return resolveUserAccountId(userId);
}
