import { describe, expect, it, vi } from 'vitest';

import { AccountSuspendedError, assertAccountActive, isAccountSuspended } from './suspension';

function db(result: { data: unknown; error: unknown } | Error) {
  const b: Record<string, unknown> = {};
  b.select = vi.fn(() => b);
  b.eq = vi.fn(() => b);
  b.maybeSingle = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  return { from: vi.fn(() => b) };
}

describe('isAccountSuspended', () => {
  it('is true when suspended_at is set', async () => {
    expect(await isAccountSuspended(db({ data: { suspended_at: '2026-12-01T00:00:00Z' }, error: null }), 'a')).toBe(true);
  });

  it('is false when active or missing', async () => {
    expect(await isAccountSuspended(db({ data: { suspended_at: null }, error: null }), 'a')).toBe(false);
    expect(await isAccountSuspended(db({ data: null, error: null }), 'a')).toBe(false);
  });

  it('fails open on a lookup error or a throw', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await isAccountSuspended(db({ data: null, error: { message: 'boom' } }), 'a')).toBe(false);
    expect(await isAccountSuspended(db(new Error('network')), 'a')).toBe(false);
    expect(await isAccountSuspended({}, 'a')).toBe(false);
    spy.mockRestore();
  });
});

describe('assertAccountActive', () => {
  it('throws AccountSuspendedError for a suspended account', async () => {
    await expect(
      assertAccountActive(db({ data: { suspended_at: '2026-12-01T00:00:00Z' }, error: null }), 'acct-9'),
    ).rejects.toBeInstanceOf(AccountSuspendedError);
  });

  it('resolves for an active account', async () => {
    await expect(assertAccountActive(db({ data: { suspended_at: null }, error: null }), 'a')).resolves.toBeUndefined();
  });
});
