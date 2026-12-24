import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/v1/respond';

const mocks = vi.hoisted(() => ({
  findActiveApiKeyByHash: vi.fn(),
  touchApiKeyLastUsed: vi.fn(),
  afterCallbacks: [] as Array<() => unknown>,
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (callback: () => unknown) => {
    mocks.afterCallbacks.push(callback);
  },
}));

vi.mock('@/lib/db/repositories/platform.repo', () => ({
  findActiveApiKeyByHash: mocks.findActiveApiKeyByHash,
  touchApiKeyLastUsed: mocks.touchApiKeyLastUsed,
}));

import { findActiveKeyByHash, touchLastUsed } from './store';

const activeRow = {
  id: 'key-1',
  account_id: 'acct-1',
  created_by: null,
  scopes: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.afterCallbacks = [];
  mocks.findActiveApiKeyByHash.mockResolvedValue(null);
  mocks.touchApiKeyLastUsed.mockResolvedValue(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('findActiveKeyByHash', () => {
  it('returns the row for an active key', async () => {
    mocks.findActiveApiKeyByHash.mockResolvedValue(activeRow);
    await expect(findActiveKeyByHash('h')).resolves.toEqual(activeRow);
  });

  it('returns null when no key matches', async () => {
    await expect(findActiveKeyByHash('h')).resolves.toBeNull();
  });

  it('throws a 503 ApiError when the lookup fails', async () => {
    mocks.findActiveApiKeyByHash.mockRejectedValue(new Error('connection refused'));
    const err = await findActiveKeyByHash('h').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(503);
    expect((err as ApiError).code).toBe('unavailable');
  });
});

describe('touchLastUsed', () => {
  it('defers the bump until after the response', () => {
    touchLastUsed('key-1', 'acct-1');
    expect(mocks.afterCallbacks).toHaveLength(1);
    expect(mocks.touchApiKeyLastUsed).not.toHaveBeenCalled();
  });

  it('scopes the update to the key and its account', async () => {
    touchLastUsed('key-1', 'acct-1');
    await mocks.afterCallbacks[0]();
    expect(mocks.touchApiKeyLastUsed).toHaveBeenCalledWith('acct-1', 'key-1');
  });

  it('logs and swallows a failed bump', async () => {
    mocks.touchApiKeyLastUsed.mockRejectedValue(new Error('timeout'));
    touchLastUsed('key-1', 'acct-1');
    await expect(mocks.afterCallbacks[0]()).resolves.toBeUndefined();
    expect(console.warn).toHaveBeenCalled();
  });
});
