import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { subscribeAccountChannel } from './account-channel';

type Filter = { event: string; table: string; filter?: string };
interface Fake {
  name: string;
  bindings: { filter: Filter; callback: (payload: unknown) => void }[];
  system: (payload: unknown) => void;
}
let channels: Fake[];
let client: SupabaseClient;
const removed = vi.fn(async () => 'ok');
beforeEach(() => {
  vi.useFakeTimers();
  channels = [];
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  client = {
    channel: (name: string) => {
      const fake: Fake = { name, bindings: [], system: () => {} };
      channels.push(fake);
      const channel = {
        on: (type: string, filter: Filter, callback: (payload: unknown) => void) => {
          if (type === 'system') fake.system = callback;
          else fake.bindings.push({ filter, callback });
          return channel;
        },
        subscribe: () => channel,
      };
      return channel;
    },
    removeChannel: removed,
  } as unknown as SupabaseClient;
});
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const scope = { userId: 'ana', accountId: 'acct' };
const ready = () => channels[0].system({ extension: 'postgres_changes', status: 'ok' });

it('a tab has one channel for its account, whoever listens (SCALE-003)', () => {
  const first = { conversation: vi.fn(), connected: vi.fn() };
  const second = { notification: vi.fn(), connected: vi.fn() };
  const stop = [subscribeAccountChannel(client, scope, first)];
  ready();
  stop.push(subscribeAccountChannel(client, scope, second));
  expect(channels.map(({ name }) => name)).toEqual(['account:acct']);
  // Whoever arrives late knows it is connected.
  expect(second.connected).toHaveBeenLastCalledWith(true);

  const send = (table: string, event: string) =>
    channels[0].bindings.find(({ filter }) => filter.table === table && filter.event === event)!.callback({ eventType: event });
  send('conversations', 'UPDATE');
  send('notifications', 'INSERT');
  expect(first.conversation).toHaveBeenCalledOnce();
  expect(second.notification).toHaveBeenCalledOnce();

  stop[0]();
  vi.runAllTimers();
  expect(removed).not.toHaveBeenCalled();
  stop[1]();
  vi.advanceTimersByTime(0);
  expect(removed).toHaveBeenCalledOnce();
});

it('only asks for what is of this account; deletions carry no account to filter by', () => {
  const stop = subscribeAccountChannel(client, scope, {});
  expect(channels[0].bindings.map(({ filter }) => [filter.table, filter.event, filter.filter])).toEqual([
    ['conversations', 'INSERT', 'account_id=eq.acct'],
    ['conversations', 'UPDATE', 'account_id=eq.acct'],
    ['conversations', 'DELETE', undefined],
    ['notifications', 'INSERT', 'user_id=eq.ana'],
    ['notifications', 'UPDATE', 'user_id=eq.ana'],
    ['call_sessions', '*', 'account_id=eq.acct'],
  ]);
  stop();
});

it('changing screens does not reconnect, and another account gets its own', () => {
  const stop = subscribeAccountChannel(client, scope, {});
  stop();
  const again = subscribeAccountChannel(client, scope, {});
  vi.runAllTimers();
  expect(channels).toHaveLength(1);
  const other = subscribeAccountChannel(client, { userId: 'ana', accountId: 'otra' }, {});
  expect(channels.map(({ name }) => name)).toEqual(['account:acct', 'account:otra']);
  again();
  other();
});
