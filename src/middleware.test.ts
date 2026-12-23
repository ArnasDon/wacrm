import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';

let mockSessionCookie: string | null = null;

vi.mock('better-auth/cookies', () => ({
  getSessionCookie: () => mockSessionCookie,
}));

const { middleware } = await import('./middleware');

beforeEach(() => {
  mockSessionCookie = null;
});

afterEach(() => vi.clearAllMocks());

describe('middleware — Better Auth cookie gate', () => {
  it('redirects a signed-in user off /login to /dashboard', async () => {
    mockSessionCookie = 'session-token';
    const res = await middleware(new NextRequest('https://app.test/login'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/dashboard');
  });

  it('redirects a signed-in user with an invite token to /join/<token>', async () => {
    mockSessionCookie = 'session-token';
    const res = await middleware(new NextRequest('https://app.test/login?invite=abc123'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/join/abc123');
  });

  it('passes through for a signed-in user on a protected page', async () => {
    mockSessionCookie = 'session-token';
    const res = await middleware(new NextRequest('https://app.test/dashboard'));
    expect(res.headers.get('location')).toBeNull();
  });

  it('returns 401 for unauthenticated /api/whatsapp/* requests except webhooks', async () => {
    mockSessionCookie = null;
    const res = await middleware(new NextRequest('https://app.test/api/whatsapp/health'));
    expect(res.status).toBe(401);

    const wh = await middleware(new NextRequest('https://app.test/api/whatsapp/webhook'));
    expect(wh.status).toBe(200);
  });
});

describe('middleware — every dashboard route requires a session', () => {
  const dashboardRoutes = readdirSync(join(__dirname, 'app', '(dashboard)'), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `/${entry.name}`);

  it('finds the dashboard route group', () => {
    expect(dashboardRoutes).toContain('/dashboard');
  });

  it.each(dashboardRoutes)('redirects a signed-out visitor from %s to /login', async (route) => {
    mockSessionCookie = null;
    const res = await middleware(new NextRequest(`https://app.test${route}`));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location')!).pathname).toBe('/login');
  });
});
