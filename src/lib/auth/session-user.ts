import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { getSessionFromHeaders, type SessionUser } from '@/lib/auth/auth';
import { resolveUserAccountId } from '@/lib/db/repositories/account.repo';
import { createClient } from '@/lib/supabase/server';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

type ServerSupabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Session check using Better Auth + MongoDB.
 * Keeps `supabase` temporarily as a @deprecated Phase 3 seam for unmigrated routes.
 */
export async function getSessionUser(): Promise<
  | { ok: true; supabase: ServerSupabase; user: SessionUser }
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

  const supabase = await createClient();
  return { ok: true, supabase, user: session.user };
}

/** The caller's account_id from MongoDB profiles, or null if none. */
export async function resolveProfileAccountId(
  _supabase: ServerSupabase,
  userId: string,
): Promise<string | null> {
  return resolveUserAccountId(userId);
}
