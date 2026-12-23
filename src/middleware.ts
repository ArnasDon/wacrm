import { getSessionCookie } from 'better-auth/cookies';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * Lightweight cookie-presence gate for redirects and early 401s.
 * Cryptographic/DB session verification always runs on the server inside
 * `getCurrentAccount()`, `getSessionUser()`, and Better Auth route handlers.
 */
export async function middleware(request: NextRequest) {
  const hasSession = Boolean(getSessionCookie(request));
  const { pathname, searchParams } = request.nextUrl;

  if (
    hasSession &&
    (pathname === '/login' || pathname === '/signup' || pathname === '/forgot-password')
  ) {
    const url = request.nextUrl.clone();
    const inviteToken = searchParams.get('invite');
    if (inviteToken && (pathname === '/login' || pathname === '/signup')) {
      url.pathname = `/join/${encodeURIComponent(inviteToken)}`;
      url.search = '';
    } else {
      url.pathname = '/dashboard';
      url.search = '';
    }
    return NextResponse.redirect(url);
  }

  // Every top-level route under src/app/(dashboard)/ belongs here —
  // middleware.test.ts reads that directory and fails on a missing one.
  const protectedPaths = [
    '/dashboard',
    '/inbox',
    '/contacts',
    '/pipelines',
    '/broadcasts',
    '/automations',
    '/flows',
    '/agents',
    '/notifications',
    '/settings',
  ];
  if (!hasSession && protectedPaths.some((path) => pathname.startsWith(path))) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }

  // API routes that need auth (not webhooks)
  if (!hasSession && pathname.startsWith('/api/whatsapp/') && !pathname.includes('/webhook')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return NextResponse.next({ request });
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
