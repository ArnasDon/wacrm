import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/v1/respond';

const lookup = vi.hoisted(() => ({
  result: { data: null as unknown, error: null as unknown },
  updateResult: { error: null as unknown },
  afterCallbacks: [] as Array<() => unknown>,
  calls: [] as Array<[string, ...unknown[]]>,
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (callback: () => unknown) => {
    lookup.afterCallbacks.push(callback);
  },
}));

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => {
    const builder = {
      select: () => builder,
      update: (patch: unknown) => {
        lookup.calls.push(['update', patch]);
        return builder;
      },
      eq: (column: string, value: unknown) => {
        lookup.calls.push(['eq', column, value]);
        return builder;
      },
      maybeSingle: async () => lookup.result,
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve(lookup.updateResult).then(resolve),
    };
    return { from: () => builder };
  },
}));

const { findActiveKeyByHash, touchLastUsed } = await import('./store');

const activeRow = {
  id: 'key-1',
  account_id: 'acct-1',
  created_by: null,
  name: 'Key',
  scopes: [],
  expires_at: null,
  revoked_at: null,
};

beforeEach(() => {
  lookup.result = { data: null, error: null };
  lookup.updateResult = { error: null };
  lookup.afterCallbacks = [];
  lookup.calls = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('findActiveKeyByHash', () => {
  it('returns the row for an active key', async () => {
    lookup.result = { data: activeRow, error: null };
    await expect(findActiveKeyByHash('h')).resolves.toEqual(activeRow);
  });

  it('returns null when no key matches', async () => {
    await expect(findActiveKeyByHash('h')).resolves.toBeNull();
  });

  it('returns null for a revoked key', async () => {
    lookup.result = {
      data: { ...activeRow, revoked_at: '2026-01-01T00:00:00Z' },
      error: null,
    };
    await expect(findActiveKeyByHash('h')).resolves.toBeNull();
  });

  it('throws a 503 ApiError when the lookup fails', async () => {
    lookup.result = { data: null, error: { message: 'connection refused' } };
    const err = await findActiveKeyByHash('h').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(503);
    expect((err as ApiError).code).toBe('unavailable');
  });
});

describe('touchLastUsed', () => {
  it('defers the bump until after the response', () => {
    touchLastUsed('key-1', 'acct-1');
    expect(lookup.afterCallbacks).toHaveLength(1);
    expect(lookup.calls).toEqual([]);
  });

  it('scopes the update to the key and its account', async () => {
    touchLastUsed('key-1', 'acct-1');
    await lookup.afterCallbacks[0]();
    expect(lookup.calls.filter(([kind]) => kind === 'eq')).toEqual([
      ['eq', 'id', 'key-1'],
      ['eq', 'account_id', 'acct-1'],
    ]);
  });

  it('logs and swallows a failed bump', async () => {
    lookup.updateResult = { error: { message: 'timeout' } };
    touchLastUsed('key-1', 'acct-1');
    await expect(lookup.afterCallbacks[0]()).resolves.toBeUndefined();
    expect(console.warn).toHaveBeenCalled();
  });
});
