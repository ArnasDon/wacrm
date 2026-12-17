// What is read of a thread, and that no part of it is left out in silence.
import type { SupabaseClient } from '@supabase/supabase-js';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Message } from '@/types';
import { InboxStore } from '@/lib/inbox/store';

const db = vi.hoisted(() => ({ rows: [] as Message[], reads: 0, during: null as (() => void) | null }));
vi.mock('@/lib/supabase/client', () => {
  /** The filters a thread needs, newest first. */
  const from = () => {
    let rows = db.rows;
    let limit = Infinity;
    const query: Record<string, unknown> = {
      eq: (key: keyof Message, value: unknown) => {
        rows = rows.filter((row) => row[key] === value);
        return query;
      },
      or: (filter: string) => {
        const [, at, id] = /eq\.([^,]+),id\.lt\.([^)]+)/.exec(filter)!;
        rows = rows.filter((row) => row.created_at < at || (row.created_at === at && row.id < id));
        return query;
      },
      limit: (count: number) => {
        limit = count;
        return query;
      },
      then: (done: (value: unknown) => unknown) => {
        db.reads += 1;
        const data = rows
          .toSorted((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
          .slice(0, limit);
        db.during?.();
        db.during = null;
        return Promise.resolve({ data, error: null }).then(done);
      },
    };
    for (const name of ['select', 'order', 'abortSignal']) query[name] = () => query;
    return query;
  };
  return { createClient: () => ({ from }) };
});
const { useMessageSync } = await import('./use-message-sync');
const { useInboxMessages } = await import('./use-inbox-messages');

const row = (n: number, extra: Partial<Message> = {}): Message => ({
  id: `m${String(n).padStart(4, '0')}`,
  conversation_id: 'A',
  sender_type: 'customer',
  content_type: 'text',
  content_text: `${n}`,
  status: 'delivered',
  inbox_unread: false,
  created_at: new Date(Date.UTC(2026, 11, 16, 10) + n * 1000).toISOString(),
  ...extra,
});
const range = (from: number, to: number, extra?: Partial<Message>) =>
  Array.from({ length: to - from + 1 }, (_, i) => row(from + i, extra));
const insert = (message: Message) => ({ eventType: 'INSERT', new: message });

let store: InboxStore;
function open() {
  return renderHook(
    ({ token }) => {
      const thread = useInboxMessages(store, 'A');
      const sync = useMessageSync(
        'A', thread.messages, thread.onMessagesLoaded, token, thread.onOlderMessages, thread.messagesLoaded
      );
      return { ...thread, ...sync };
    },
    { initialProps: { token: 0 } }
  );
}
type View = ReturnType<typeof open>;
const loaded = (view: View) => view.result.current.messages.map(({ content_text }) => Number(content_text));
const settled = (view: View) =>
  waitFor(() => {
    expect(view.result.current.messagesLoaded).toBe(true);
    expect(view.result.current.syncing).toBe(false);
  });
const numbers = (from: number, to: number) => range(from, to).map(({ content_text }) => Number(content_text));

beforeEach(() => {
  Object.assign(db, { rows: [], reads: 0, during: null });
  store = new InboxStore('acct', {} as SupabaseClient);
  vi.spyOn(store, 'hydrate').mockResolvedValue();
});

it('reads as many pages as it takes to join what was already loaded', async () => {
  db.rows = range(1, 100);
  const view = open();
  await settled(view);
  db.rows = range(1, 350);
  view.rerender({ token: 1 });
  await waitFor(() => expect(loaded(view)).toEqual(numbers(1, 350)));
});

it('joins them also when a live message arrived before catching up', async () => {
  db.rows = range(1, 200);
  const view = open();
  await settled(view);
  await act(() => view.result.current.loadOlder());
  expect(loaded(view)).toEqual(numbers(1, 200));
  db.rows = range(1, 401);
  act(() => store.onMessageEvent(insert(row(401))));
  view.rerender({ token: 1 });
  await waitFor(() => expect(loaded(view)).toEqual(numbers(1, 401)));
});

it('a late message from a part not loaded waits for its page, and counts as unread', async () => {
  db.rows = range(1, 300);
  const view = open();
  await settled(view);
  db.rows = db.rows.map((item) => (item.content_text === '5' ? { ...item, inbox_unread: true } : item));
  act(() => store.onMessageEvent(insert(row(5, { inbox_unread: true }))));
  expect(loaded(view)).toEqual(numbers(201, 300));
  expect(view.result.current.olderUnread).toEqual(['m0005']);
  await act(() => view.result.current.loadOlder());
  await act(() => view.result.current.loadOlder());
  expect(loaded(view)).toEqual(numbers(1, 300));
});

it('the same when it arrives while the first page is being read', async () => {
  db.rows = range(1, 300);
  db.during = () => store.onMessageEvent(insert(row(5, { inbox_unread: true })));
  const view = open();
  await settled(view);
  expect(loaded(view)).toEqual(numbers(201, 300));
  expect(view.result.current).toMatchObject({ hasOlder: true, olderUnread: ['m0005'] });
});

it('and before it: one loose message is not a loaded thread', async () => {
  db.rows = range(1, 500);
  store.openThread('A');
  store.onMessageEvent(insert(row(5)));
  const view = open();
  await settled(view);
  expect(db.reads).toBe(1);
  expect(loaded(view)).toEqual(numbers(401, 500));
  expect(view.result.current.hasOlder).toBe(true);
});

it('finds an unread message behind a page with none from the customer', async () => {
  db.rows = [row(1, { inbox_unread: true }), ...range(2, 130, { sender_type: 'agent' })];
  const view = open();
  await settled(view);
  expect(view.result.current.olderUnread).toEqual(['m0001']);
});
