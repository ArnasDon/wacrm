import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  verifyEmail: vi.fn(),
  getAuth: vi.fn(),
}));

vi.mock('@/lib/auth/auth', () => ({
  getAuth: mocks.getAuth,
}));

import { GET } from './route';

function request(query: string): Request {
  return new Request(`http://localhost:3000/auth/callback?${query}`);
}

beforeEach(() => {
  mocks.verifyEmail.mockResolvedValue({ status: true });
  mocks.getAuth.mockResolvedValue({
    api: { verifyEmail: mocks.verifyEmail },
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('GET /auth/callback (Better Auth)', () => {
  it('verifies an email token and redirects to validated next path', async () => {
    const res = await GET(request('token=tok-123&next=%2Fdashboard'));
    expect(mocks.verifyEmail).toHaveBeenCalledWith({ query: { token: 'tok-123' } });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/dashboard');
  });

  it('forwards recovery tokens to /reset-password?token=...', async () => {
    const res = await GET(request('token=rec-1&type=recovery'));
    expect(mocks.verifyEmail).not.toHaveBeenCalled();
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/reset-password?token=rec-1');
  });

  it('refuses off-origin next paths and falls back to /dashboard', async () => {
    for (const next of ['//evil.example', 'https://evil.example', '/\\x']) {
      const res = await GET(request(`token=abc&next=${encodeURIComponent(next)}`));
      expect(res.headers.get('location')).toBe('/dashboard');
    }
  });

  it('redirects failed verification to /login?error=link_invalid', async () => {
    mocks.verifyEmail.mockRejectedValue(new Error('invalid token'));
    const res = await GET(request('token=bad'));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/login?error=link_invalid');
  });

  it('reports upstream expired error without calling Better Auth', async () => {
    const res = await GET(request('error=access_denied&error_code=otp_expired'));
    expect(mocks.getAuth).not.toHaveBeenCalled();
    expect(res.headers.get('location')).toBe('/login?error=link_expired');
  });

  it('treats missing token as invalid link', async () => {
    const res = await GET(request('next=%2Fdashboard'));
    expect(mocks.getAuth).not.toHaveBeenCalled();
    expect(res.headers.get('location')).toBe('/login?error=link_invalid');
  });

  it('emits relative Location with no-store cache control', async () => {
    const res = await GET(request('token=abc&next=%2Fjoin%2Ftoken-1'));
    expect(res.headers.get('location')).toBe('/join/token-1');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
