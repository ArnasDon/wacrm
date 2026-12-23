import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AccountForbiddenError,
  AccountRepoError,
  AccountValidationError,
} from '@/lib/db/repositories/account-errors';

const h = vi.hoisted(() => ({
  role: 'agent' as string,
  leaveAccount: vi.fn<() => Promise<string>>(),
}));

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: vi.fn(async () => ({
    userId: 'user-1',
    accountId: 'acc-shared',
    role: h.role,
    account: { id: 'acc-shared', name: 'Shared' },
  })),
  toErrorResponse: vi.fn((err: unknown) => {
    if (err instanceof AccountRepoError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    return Response.json({ error: 'internal' }, { status: 500 });
  }),
}));

vi.mock('@/lib/db/repositories/account.repo', () => ({
  leaveAccount: () => h.leaveAccount(),
}));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => Response.json({ error: 'limited' }, { status: 429 }),
  RATE_LIMITS: { adminAction: { limit: 30, windowMs: 60_000 } },
}));

import { POST } from './route';

beforeEach(() => {
  h.role = 'agent';
  h.leaveAccount.mockResolvedValue('acc-personal');
});

describe('POST /api/account/leave', () => {
  it.each(['admin', 'agent', 'viewer'])(
    'lets a %s leave and returns their personal account',
    async (role) => {
      h.role = role;
      const res = await POST();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, newPersonalAccountId: 'acc-personal' });
      expect(h.leaveAccount).toHaveBeenCalledTimes(1);
    },
  );

  it('refuses the owner without calling leaveAccount', async () => {
    h.role = 'owner';
    const res = await POST();
    expect(res.status).toBe(400);
    expect(h.leaveAccount).not.toHaveBeenCalled();
  });

  it('maps AccountValidationError to 400', async () => {
    h.leaveAccount.mockRejectedValue(new AccountValidationError('owner cannot leave'));
    const res = await POST();
    expect(res.status).toBe(400);
  });

  it('maps AccountForbiddenError to 403', async () => {
    h.leaveAccount.mockRejectedValue(new AccountForbiddenError('Unauthorized'));
    const res = await POST();
    expect(res.status).toBe(403);
  });

  it('returns 500 for an unexpected repository failure', async () => {
    h.leaveAccount.mockRejectedValue(new Error('boom'));
    const res = await POST();
    expect(res.status).toBe(500);
  });
});
