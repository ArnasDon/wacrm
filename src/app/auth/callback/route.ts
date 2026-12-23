import { getAuth } from '@/lib/auth/auth';
import {
  loginFailurePath,
  parseSupabaseError,
  relativeRedirect,
  safeNextPath,
} from '@/lib/auth/callback';

export const dynamic = 'force-dynamic';

/**
 * Auth callback route.
 * Better Auth handles email verification and password reset links directly under
 * `/api/auth/verify-email` and `/api/auth/reset-password/:token`; this route
 * remains as a safe redirect shim for emailed `callbackURL` / legacy links.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const next = safeNextPath(searchParams.get('next'));

  const upstreamError = parseSupabaseError(searchParams);
  if (upstreamError) {
    return relativeRedirect(loginFailurePath(upstreamError));
  }

  const token = searchParams.get('token');
  const type = searchParams.get('type');

  if (!token) {
    return relativeRedirect(loginFailurePath('link_invalid'));
  }

  if (type === 'recovery') {
    return relativeRedirect(`/reset-password?token=${encodeURIComponent(token)}`);
  }

  try {
    const auth = await getAuth();
    await auth.api.verifyEmail({ query: { token } });
  } catch (err) {
    console.warn('[GET /auth/callback] verification failed:', {
      name: err instanceof Error ? err.name : 'Error',
    });
    return relativeRedirect(loginFailurePath('link_invalid'));
  }

  return relativeRedirect(next);
}
