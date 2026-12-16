import { beforeEach, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Conversation, Message } from '@/types';

const load = vi.hoisted(() => ({
  pages: vi.fn<() => AsyncGenerator<Conversation[]>>(),
  changed: vi.fn<(...args: unknown[]) => Promise<Conversation[] | null>>(),
}));
vi.mock('./load-conversations', () => ({
  conversationPages: load.pages,
  changedConversations: load.changed,
}));
const { FULL_REFRESH_MS, InboxStore } = await import('./store');

const at = (minute: number) => new Date(Date.UTC(2026, 11, 16, 12, minute)).toISOString();
const row = (id: string, minute: number, extra: Partial<Conversation> = {}) =>
  ({
    id,
    status: 'open',
    unread_count: 0,
    unread_revision: 0,
    last_message_at: at(minute),
    last_message_text: `${id} ${minute}`,
    created_at: at(0),
    updated_at: at(minute),
    contact: { id: `contact-${id}`, name: id, updated_at: at(0) },
    ...extra,
  }) as Conversation;
const message = (conversation_id: string, minute: number) =>
  ({
    id: `m-${conversation_id}-${minute}`,
    conversation_id,
    sender_type: 'customer',
    content_type: 'text',
    content_text: 'hola',
    status: 'delivered',
    created_at: at(minute),
  }) as Message;
const pages = (...list: Conversation[][]) =>
  load.pages.mockImplementation(async function* () {
    yield* list;
  });
const create = () => new InboxStore('account', {} as SupabaseClient);
const ids = (store: InstanceType<typeof InboxStore>) =>
  store.getState().conversations.map((item) => item.id);

beforeEach(() => {
  load.pages.mockReset();
  load.changed.mockReset().mockResolvedValue([]);
  vi.useRealTimers();
});

it('shows the first page before the rest, and knows when the list is whole', async () => {
  let release!: () => void;
  const gate = new Promise<void>((done) => (release = done));
  load.pages.mockImplementation(async function* () {
    yield [row('A', 9)];
    await gate;
    yield [row('B', 8)];
  });
  const store = create();
  const loading = store.refresh();
  await vi.waitFor(() => expect(store.getState().loaded).toBe(true));
  expect(ids(store)).toEqual(['A']);
  expect(store.getState().complete).toBe(false);
  release();
  await loading;
  expect(ids(store)).toEqual(['A', 'B']);
  expect(store.getState().complete).toBe(true);
});

it('moves only the chat with the new message, leaving the other rows untouched', async () => {
  pages([row('A', 9), row('B', 8), row('C', 7)]);
  const store = create();
  await store.refresh();
  const [a, b] = store.getState().conversations;
  store.onMessageEvent({ eventType: 'INSERT', new: message('C', 10) });
  expect(ids(store)).toEqual(['C', 'A', 'B']);
  expect(store.getState().conversations[0].last_message_text).toBe('hola');
  expect(store.getState().conversations[1]).toBe(a);
  expect(store.getState().conversations[2]).toBe(b);
});

it('ignores a late message for the preview and breaks ties the same way every time', async () => {
  pages([row('B', 9), row('A', 9)]);
  const store = create();
  await store.refresh();
  const before = store.getState().conversations;
  store.onMessageEvent({ eventType: 'INSERT', new: message('A', 2) });
  expect(store.getState().conversations).toBe(before);
  expect(ids(store)).toEqual(['B', 'A']);
});

it('refreshes with the changes only, keeping unchanged rows and what is on screen', async () => {
  pages([row('A', 9), row('B', 8)]);
  const store = create();
  await store.refresh();
  const a = store.getState().conversations[0];
  load.changed.mockResolvedValue([row('A', 9), row('C', 10)]);
  await store.refresh();
  expect(load.pages).toHaveBeenCalledTimes(1);
  expect(load.changed.mock.calls[0][1]).toBe(at(8)); // one minute of overlap
  expect(ids(store)).toEqual(['C', 'A', 'B']);
  expect(store.getState().conversations[1]).toBe(a);
});

it('reads the whole list again once it is old, and drops what was deleted', async () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 16, 13) });
  pages([row('A', 9), row('B', 8)]);
  const store = create();
  await store.refresh();
  pages([row('A', 9)]);
  vi.advanceTimersByTime(FULL_REFRESH_MS + 1);
  await store.refresh();
  expect(load.changed).not.toHaveBeenCalled();
  expect(ids(store)).toEqual(['A']);
});

it('keeps a chat that changed while the pages were loading and slipped past them', async () => {
  pages([row('A', 9), row('B', 8)]);
  const store = create();
  await store.refresh();
  load.pages.mockImplementation(async function* () {
    store.onMessageEvent({ eventType: 'INSERT', new: message('B', 11) });
    yield [row('A', 9)];
  });
  await store.refresh('full');
  expect(ids(store)).toEqual(['B', 'A']);
});

it('collapses simultaneous refreshes into one follow-up', async () => {
  pages([row('A', 9)]);
  const store = create();
  await Promise.all([store.refresh(), store.refresh(), store.refresh()]);
  expect(load.pages).toHaveBeenCalledTimes(1);
  expect(load.changed).toHaveBeenCalledTimes(1);
});

it('a failed refresh keeps the list, and a failed first load says so', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const fail = () =>
    load.pages.mockImplementation(async function* () {
      throw new Error('offline');
    });
  fail();
  const store = create();
  await store.refresh();
  expect(store.getState()).toMatchObject({ loaded: false, failed: true });
  pages([row('A', 9)]);
  await store.refresh();
  expect(store.getState()).toMatchObject({ loaded: true, failed: false });
  fail();
  await store.refresh('full');
  expect(ids(store)).toEqual(['A']);
});

it('discards a response that arrives after the account was left', async () => {
  let release!: () => void;
  const gate = new Promise<void>((done) => (release = done));
  load.pages.mockImplementation(async function* () {
    await gate;
    yield [row('A', 9)];
  });
  const store = create();
  const loading = store.refresh();
  store.stop();
  release();
  await loading;
  expect(store.getState().conversations).toEqual([]);
  expect(store.getState().loaded).toBe(false);
});

it('an unread snapshot with nothing new changes nothing, and reveals a missing chat once', async () => {
  pages([row('A', 9)]);
  const store = create();
  await store.refresh();
  const before = store.getState();
  store.applySnapshot([row('A', 9)]);
  expect(store.getState()).toBe(before);
  load.changed.mockResolvedValue([row('Z', 12)]);
  store.applySnapshot([row('A', 9), row('Z', 12)]);
  store.applySnapshot([row('A', 9), row('Z', 12)]);
  await vi.waitFor(() => expect(ids(store)).toEqual(['Z', 'A']));
  expect(load.changed).toHaveBeenCalledTimes(1);
});
