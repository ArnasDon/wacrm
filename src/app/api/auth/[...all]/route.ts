import { NextResponse } from 'next/server';
import { toNextJsHandler } from 'better-auth/next-js';
import { getAuth } from '@/lib/auth/auth';
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const RATE_LIMITED_POST_SUFFIXES = [
  '/request-password-reset',
  '/forget-password',
  '/send-verification-email',
];

export async function GET(request: Request) {
  const auth = await getAuth();
  return toNextJsHandler(auth).GET(request);
}

export async function POST(request: Request) {
  const pathname = new URL(request.url).pathname;

  // Section 4B: rate-limit resend verification and password reset requests.
  if (RATE_LIMITED_POST_SUFFIXES.some((suffix) => pathname.endsWith(suffix))) {
    const ip = getClientIp(request);
    const limit = checkRateLimit(`authEmail:${pathname}:${ip}`, RATE_LIMITS.authEmail);
    if (!limit.success) return rateLimitResponse(limit);

    const auth = await getAuth();
    const res = await toNextJsHandler(auth).POST(request);

    // Non-enumerating: never disclose whether an email address is registered.
    if (res.status === 400 || res.status === 404) {
      const cloned = res.clone();
      const body = (await cloned.json().catch(() => null)) as { code?: string; message?: string } | null;
      const msg = `${body?.code ?? ''} ${body?.message ?? ''}`.toLowerCase();
      if (msg.includes('user not found') || msg.includes('user_not_found')) {
        return NextResponse.json({ status: true });
      }
    }
    return res;
  }

  const auth = await getAuth();
  return toNextJsHandler(auth).POST(request);
}
