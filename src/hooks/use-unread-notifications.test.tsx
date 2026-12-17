import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { publishPulse, type InboxPulse } from '@/lib/inbox/pulse';
import type { AccountListener } from '@/lib/inbox/account-channel';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(async () => ({ data: 0, error: null })),
  listeners: [] as AccountListener[],
  auth: { user: { id: 'ana' }, accountId: 'acct' },
}));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc: mocks.rpc }) }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/inbox/account-channel', () => ({
  subscribeAccountChannel: (_client: unknown, _scope: unknown, listener: AccountListener) => {
    mocks.listeners.push(listener);
    return () => {};
  },
}));
const { useUnreadNotifications } = await import('./use-unread-notifications');

const pulse = (notifications: number) =>
  act(() => publishPulse('ana:acct', { notifications } as InboxPulse));
const emit = (eventType: string, read_at: string | null) =>
  act(() => mocks.listeners.forEach((listener) => listener.notification?.({ eventType, new: { read_at } } as never)));
beforeEach(() => {
  mocks.listeners = [];
  mocks.auth = { user: { id: 'ana' }, accountId: 'acct' };
});

it('counts from the pulse, and moves with each event in between', () => {
  const { result } = renderHook(() => useUnreadNotifications());
  pulse(3);
  expect(result.current).toBe(3);
  emit('INSERT', null);
  expect(result.current).toBe(4);
  emit('UPDATE', '2026-12-16T12:00:00Z');
  expect(result.current).toBe(3);
  // An event was lost: the next pulse puts it right.
  pulse(1);
  expect(result.current).toBe(1);
});

it('one that appears later starts from what is known, and the due tasks are processed once', () => {
  pulse(5);
  const phone = renderHook(() => useUnreadNotifications('mobile'));
  renderHook(() => useUnreadNotifications());
  expect(phone.result.current).toBe(5);
  expect(mocks.rpc.mock.calls).toEqual([['process_due_tasks']]);
});

it('another account starts from zero', () => {
  pulse(5);
  const { result, rerender } = renderHook(() => useUnreadNotifications());
  expect(result.current).toBe(5);
  mocks.auth = { ...mocks.auth, accountId: 'otra' };
  rerender();
  expect(result.current).toBe(0);
});
