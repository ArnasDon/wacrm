import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AccountListener } from '@/lib/inbox/account-channel';

interface Channel {
  name: string;
  bindings: { filter: { event: string; table: string; filter?: string }; callback: (payload: unknown) => void }[];
  system: (status: string) => void;
}
const mocks = vi.hoisted(() => ({ channels: [] as Channel[], account: null as AccountListener | null, removed: [] as string[], auth: { user: { id: 'ana' }, accountId: 'acct' } }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/inbox/account-channel', () => ({
  subscribeAccountChannel: (_client: unknown, _scope: unknown, listener: AccountListener) => {
    mocks.account = listener;
    return () => {};
  },
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    channel: (name: string) => {
      const own: Channel = { name, bindings: [], system: () => {} };
      mocks.channels.push(own);
      const channel = {
        name,
        on: (type: string, filter: Channel['bindings'][number]['filter'], callback: (payload: unknown) => void) => {
          if (type === 'system') own.system = (status) => callback({ extension: 'postgres_changes', status });
          else own.bindings.push({ filter, callback });
          return channel;
        },
        subscribe: () => channel,
      };
      return channel;
    },
    removeChannel: async ({ name }: { name: string }) => void mocks.removed.push(name),
  }),
}));
const { useRealtime } = await import('./use-realtime');

beforeEach(() => {
  mocks.channels = [];
  mocks.removed = [];
});

it('only the messages of the open chat are followed one by one (SCALE-003)', async () => {
  const onMessageEvent = vi.fn();
  const { result, rerender } = renderHook(
    ({ conversationId }: { conversationId: string | null }) => useRealtime({ conversationId, onMessageEvent }),
    { initialProps: { conversationId: null as string | null } }
  );
  expect(mocks.channels).toEqual([]);
  act(() => mocks.account!.connected!(true));
  expect(result.current.isConnected).toBe(true);

  rerender({ conversationId: 'A' });
  expect(mocks.channels[0].bindings.map(({ filter }) => [filter.table, filter.event, filter.filter])).toEqual([
    ['messages', 'INSERT', 'conversation_id=eq.A'],
    ['messages', 'UPDATE', 'conversation_id=eq.A'],
  ]);
  expect(result.current.isConnected).toBe(false);
  act(() => mocks.channels[0].system('ok'));
  expect(result.current.isConnected).toBe(true);
  mocks.channels[0].bindings[0].callback({ eventType: 'INSERT', new: { id: 'm' } });
  expect(onMessageEvent).toHaveBeenCalledWith({ eventType: 'INSERT', new: { id: 'm' } });

  rerender({ conversationId: 'B' });
  expect(mocks.removed).toEqual(['thread:A']);
  expect(mocks.channels[1].name).toBe('thread:B');
});

it('a thread that was cut off is read again on coming back, not on opening', async () => {
  vi.useFakeTimers();
  try {
    const onMessageGap = vi.fn();
    const recovery = vi.fn();
    window.addEventListener('inbox-reconnected', recovery);
    const { unmount } = renderHook(() => useRealtime({ conversationId: 'A', onMessageGap }));
    act(() => mocks.channels[0].system('ok'));
    expect(onMessageGap).not.toHaveBeenCalled();
    await act(async () => {
      mocks.channels[0].system('error');
      await vi.advanceTimersByTimeAsync(1000);
    });
    act(() => mocks.channels[1].system('ok'));
    expect(onMessageGap).toHaveBeenCalledOnce();
    // The rest of the app has nothing to catch up with.
    expect(recovery).not.toHaveBeenCalled();
    window.removeEventListener('inbox-reconnected', recovery);
    unmount();
  } finally {
    vi.useRealTimers();
  }
});
