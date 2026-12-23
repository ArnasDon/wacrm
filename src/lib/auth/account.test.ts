import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSessionFromHeaders: vi.fn(),
  getAccountContextByUserId: vi.fn(),
  ensurePersonalAccountForUser: vi.fn(),
  createClient: vi.fn(async () => ({})),
}));

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock('@/lib/auth/auth', () => ({
  getSessionFromHeaders: mocks.getSessionFromHeaders,
}));

vi.mock('@/lib/db/repositories/account.repo', () => ({
  getAccountContextByUserId: mocks.getAccountContextByUserId,
  ensurePersonalAccountForUser: mocks.ensurePersonalAccountForUser,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient,
}));

const { getCurrentAccount, requireRole, UnauthorizedError, ForbiddenError } = await import(
  './account'
);

afterEach(() => {
  vi.clearAllMocks();
});

describe('getCurrentAccount (Better Auth + MongoDB)', () => {
  it('resolves verified session and MongoDB account context', async () => {
    mocks.getSessionFromHeaders.mockResolvedValue({
      user: { id: 'user-1', email: 'a@test.com', name: 'Alice', emailVerified: true },
      sessionId: 'sess-1',
    });
    mocks.getAccountContextByUserId.mockResolvedValue({
      userId: 'user-1',
      accountId: 'acct-1',
      role: 'owner',
      account: { id: 'acct-1', name: 'Acme' },
    });

    const ctx = await getCurrentAccount();
    expect(ctx).toMatchObject({
      userId: 'user-1',
      accountId: 'acct-1',
      role: 'owner',
      account: { id: 'acct-1', name: 'Acme' },
    });
    expect(mocks.ensurePersonalAccountForUser).not.toHaveBeenCalled();
  });

  it('self-heals missing profile/account by running ensurePersonalAccountForUser', async () => {
    mocks.getSessionFromHeaders.mockResolvedValue({
      user: { id: 'user-2', email: 'b@test.com', name: 'Bob', emailVerified: false },
      sessionId: 'sess-2',
    });
    mocks.getAccountContextByUserId
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        userId: 'user-2',
        accountId: 'acct-2',
        role: 'owner',
        account: { id: 'acct-2', name: 'Bob' },
      });
    mocks.ensurePersonalAccountForUser.mockResolvedValue({});

    const ctx = await getCurrentAccount();
    expect(mocks.ensurePersonalAccountForUser).toHaveBeenCalledWith({
      userId: 'user-2',
      email: 'b@test.com',
      fullName: 'Bob',
    });
    expect(ctx.accountId).toBe('acct-2');
  });

  it('throws UnauthorizedError when there is no session', async () => {
    mocks.getSessionFromHeaders.mockResolvedValue(null);
    await expect(getCurrentAccount()).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('throws ForbiddenError if profile still cannot be resolved', async () => {
    mocks.getSessionFromHeaders.mockResolvedValue({
      user: { id: 'user-3', email: 'c@test.com', name: 'Cara', emailVerified: false },
      sessionId: 'sess-3',
    });
    mocks.getAccountContextByUserId.mockResolvedValue(null);
    mocks.ensurePersonalAccountForUser.mockResolvedValue({});

    await expect(getCurrentAccount()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('enforces minimum role in requireRole', async () => {
    mocks.getSessionFromHeaders.mockResolvedValue({
      user: { id: 'user-4', email: 'd@test.com', name: 'Dan', emailVerified: true },
      sessionId: 'sess-4',
    });
    mocks.getAccountContextByUserId.mockResolvedValue({
      userId: 'user-4',
      accountId: 'acct-4',
      role: 'agent',
      account: { id: 'acct-4', name: 'Team' },
    });

    await expect(requireRole('agent')).resolves.toMatchObject({ role: 'agent' });
    await expect(requireRole('admin')).rejects.toBeInstanceOf(ForbiddenError);
  });
});
