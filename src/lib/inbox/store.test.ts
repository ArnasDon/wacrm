import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Conversation, Message } from '@/types';
import type { InboxPulse } from './pulse';

const load = vi.hoisted(() => ({
  pages: vi.fn<() => AsyncGenerator<Conversation[]>>(),
  changed: vi.fn<(...args: unknown[]) => Promise<Conversation[] | null>>(),
  view: vi.fn<(...args: unknown[]) => Promise<Conversation[]>>(),
  undated: vi.fn<() => Promise<Conversation[]>>(),
}));
vi.mock('./load-conversations', () => ({
  conversationPages: load.pages,
  changedConversations: load.changed,
}));
vi.mock('./view-pages', async (original) => ({
  ...(await original<typeof import('./view-pages')>()),
  viewPage: load.view,
  undatedConversations: load.undated,
}));
const { FULL_REFRESH_MS, InboxStore, REALTIME_GRACE_MS, SEARCH_PAUSE_MS } = await import('./store');
const { forgetOtherWork } = await import('./draft-storage');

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
  load.view.mockReset().mockResolvedValue([]);
  load.undated.mockReset().mockResolvedValue([]);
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

const pulse = (rows: object[], over = {}) =>
  ({
    at: at(30), unread: 0, queues: { all: 10_000, mine: 4, unassigned: 9_990, ai: 3, team: 6 }, rows, more: false, initial: false,
    notifications: 0, ringing: null, calls: false, access: null, ...over,
  }) as InboxPulse;

describe('an account that does not fit (SCALE-002)', () => {
  // 10,000 chats, one per minute going back; every tenth one is closed.
  const past = (i: number) => new Date(Date.UTC(2026, 11, 16, 12) - i * 60_000).toISOString();
  const chat = (i: number, extra: Partial<Conversation> = {}) => {
    const id = `c${String(i).padStart(5, '0')}`;
    return { ...row(id, 0), last_message_at: past(i), updated_at: past(i), created_at: past(i + 1000), status: i % 10 ? 'open' : 'closed', ...extra } as Conversation;
  };
  const range = (from: number, to: number, pick: (i: number) => boolean = () => true) =>
    Array.from({ length: to - from }, (_, i) => from + i).filter(pick).map((i) => chat(i));
  let read: number;
  beforeEach(() => {
    read = 0;
    load.pages.mockImplementation(async function* () {
      for (const [from, to] of [[0, 100], [100, 500], [500, 900], [900, 1300]]) {
        read += to - from;
        yield range(from, to);
      }
    });
  });
  const windowed = async () => {
    const store = create();
    await store.refresh();
    return store;
  };
  const scrollTo = (store: InstanceType<typeof InboxStore>, id: string) =>
    store.saveListPosition({ top: 0, rows: [{ id, offset: 0 }] });

  it('opens with the most recent ones, and not with all of them', async () => {
    const store = await windowed();
    expect(read).toBe(500);
    expect(store.getState().conversations).toHaveLength(500);
    expect(store.getState()).toMatchObject({ loaded: true, complete: false });
    expect(load.view).not.toHaveBeenCalled();
  });

  it('elsewhere in the app the first page is enough, until the inbox is opened', async () => {
    const store = create();
    store.start('preview');
    await store.refresh();
    expect(read).toBe(100);
    store.setView({ filter: 'closed' });
    expect(load.view).not.toHaveBeenCalled();
    store.start('window');
    await store.refresh();
    expect(store.getState().conversations).toHaveLength(500);
    await vi.waitFor(() => expect(load.view).toHaveBeenCalledOnce());
  });

  it('asks for the next ones near the end, from the last one read', async () => {
    const store = await windowed();
    load.view.mockResolvedValueOnce(range(500, 600));
    scrollTo(store, 'c00100');
    expect(load.view).not.toHaveBeenCalled();
    scrollTo(store, 'c00450');
    scrollTo(store, 'c00451');
    expect(load.view).toHaveBeenCalledOnce();
    expect(load.view.mock.calls[0][2]).toEqual({ at: past(499), id: 'c00499' });
    await vi.waitFor(() => expect(store.getState().conversations).toHaveLength(600));
    load.view.mockResolvedValueOnce(range(600, 650));
    scrollTo(store, 'c00580');
    await vi.waitFor(() => expect(store.getState().complete).toBe(true));
    // Nothing is left out there: from here on it works as a small account.
    scrollTo(store, 'c00640');
    store.setView({ filter: 'closed' });
    expect(load.view).toHaveBeenCalledTimes(2);
  });

  it('closed chats come from the server, below the ones already here', async () => {
    const store = await windowed();
    const closed = range(500, 1500, (i) => i % 10 === 0);
    load.view.mockResolvedValueOnce(closed);
    store.setView({ filter: 'closed' });
    expect(load.view.mock.calls[0].slice(1, 3)).toEqual([expect.objectContaining({ filter: 'closed' }), { at: past(499), id: 'c00499' }]);
    await vi.waitFor(() => expect(store.getState().conversations).toHaveLength(600));

    // Going back to every chat, what is further down would hide a gap.
    store.setView({ filter: 'all' });
    expect(store.getState().conversations).toHaveLength(500);
    expect(store.getState().conversations.at(-1)!.id).toBe('c00499');
    // And what was read once is not read again.
    store.setView({ filter: 'closed' });
    expect(store.getState().conversations).toHaveLength(600);
    expect(load.view).toHaveBeenCalledOnce();
  });

  it('searches on the server once typing stops, and says when there is nothing else', async () => {
    const store = await windowed();
    vi.useFakeTimers();
    for (const search of ['q', 'qu', 'qui']) store.setView({ search });
    expect(load.view).not.toHaveBeenCalled();
    load.view.mockResolvedValueOnce([chat(7000)]);
    await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
    expect(load.view).toHaveBeenCalledOnce();
    expect(load.view.mock.calls[0][1]).toMatchObject({ search: 'qui' });
    expect(store.getState().complete).toBe(true);
    expect(ids(store)).toContain('c07000');
  });

  it('an answer for filters already changed is thrown away', async () => {
    const store = await windowed();
    let release!: (rows: Conversation[]) => void;
    load.view.mockImplementationOnce(() => new Promise((done) => (release = done)));
    store.setView({ filter: 'closed' });
    load.view.mockResolvedValueOnce([]);
    store.setView({ filter: 'pending' });
    await vi.waitFor(() => expect(store.getState().complete).toBe(true));
    release([chat(8000)]);
    await Promise.resolve();
    expect(ids(store)).not.toContain('c08000');
  });

  it('the oldest first are read from the other end', async () => {
    const store = await windowed();
    load.view.mockResolvedValueOnce(range(9900, 10_000).reverse());
    store.setView({ oldestFirst: true });
    expect(load.view.mock.calls[0][2]).toBeNull();
    await vi.waitFor(() => expect(store.getState().conversations).toHaveLength(100));
    expect(store.getState().conversations[0].id).toBe('c09900');
  });

  it('without a connection it keeps what it has, says so, and tries again on coming back', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = await windowed();
    load.view.mockRejectedValueOnce(new Error('offline'));
    store.setView({ filter: 'closed' });
    await vi.waitFor(() => expect(store.getState().moreFailed).toBe(true));
    expect(store.getState()).toMatchObject({ complete: false, loadingMore: false });
    expect(store.getState().conversations).toHaveLength(500);
    load.view.mockResolvedValueOnce([chat(700)]);
    store.resync();
    await vi.waitFor(() => expect(store.getState().complete).toBe(true));
    expect(store.getState().moreFailed).toBe(false);
  });

  it('a chat from further down comes up with its new message; a change that leaves it there does not', async () => {
    const maybeSingle = vi.fn(async () => ({ data: chat(7000, { last_message_at: at(5) }), error: null }));
    const query = { select: () => query, eq: () => query, maybeSingle };
    const store = new InboxStore('account', { from: () => query } as unknown as SupabaseClient);
    await store.refresh();
    const event = (extra: Partial<Conversation>) =>
      store.onConversationEvent({ eventType: 'UPDATE', new: { ...chat(7000), ...extra }, old: {} });
    event({ status: 'closed' });
    expect(maybeSingle).not.toHaveBeenCalled();
    event({ last_message_at: at(5) });
    await vi.waitFor(() => expect(ids(store)[0]).toBe('c07000'));
  });

  it('a broadcast that moves hundreds of them does not read them one by one', async () => {
    const maybeSingle = vi.fn(async () => ({ data: null, error: null }));
    const query = { select: () => query, eq: () => query, maybeSingle };
    const store = new InboxStore('account', { from: () => query } as unknown as SupabaseClient);
    await store.refresh();
    vi.useFakeTimers();
    load.changed.mockClear();
    for (let i = 6000; i < 6300; i++)
      store.onConversationEvent({ eventType: 'UPDATE', new: chat(i, { last_message_at: at(5) }), old: {} });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(maybeSingle.mock.calls.length).toBeLessThanOrEqual(5);
    expect(load.changed.mock.calls.length + load.pages.mock.calls.length - 1).toBeLessThanOrEqual(2);
  });

  it('a later full reading keeps what had been scrolled to, with its changes', async () => {
    const store = await windowed();
    load.view.mockResolvedValueOnce(range(500, 600));
    scrollTo(store, 'c00450');
    await vi.waitFor(() => expect(store.getState().conversations).toHaveLength(600));
    load.changed.mockResolvedValue([chat(550, { status: 'pending', updated_at: at(1) })]);
    await store.refresh('full');
    expect(store.getState().conversations).toHaveLength(600);
    expect(store.getState().conversations.find(({ id }) => id === 'c00550')!.status).toBe('pending');
    // Too many changes to follow: what is below can no longer be trusted.
    load.changed.mockResolvedValue(null);
    await store.refresh('full');
    expect(store.getState().conversations).toHaveLength(500);
  });

  it('a chat opened from a link stays in the list wherever it is', async () => {
    const store = await windowed();
    store.openThread('c07000');
    store.addConversation(chat(7000));
    expect(ids(store).at(-1)).toBe('c07000');
    store.openThread('c00003');
    expect(ids(store)).not.toContain('c07000');
  });

  it('one just created without messages is in sight, though the server lists it last', async () => {
    load.undated.mockResolvedValue([{ ...chat(0), id: 'nuevo', last_message_at: undefined, created_at: at(1) } as Conversation]);
    const store = await windowed();
    expect(ids(store)[0]).toBe('nuevo');
  });

  it('the queues are counted by the server', async () => {
    const store = await windowed();
    store.reconcile(pulse([]));
    expect(store.getState().queueCounts).toMatchObject({ all: 10_000, team: 6 });
  });
});

describe('what the pulse finds (SCALE-001, SCALE-003)', () => {
  it('with Realtime down, the next pulse brings the change', async () => {
    pages([row('A', 9), row('B', 8)]);
    const store = create();
    await store.refresh();
    load.changed.mockResolvedValue([row('B', 12, { status: 'closed' })]);
    store.reconcile(pulse([{ id: 'B', updated_at: at(12) }]));
    await vi.waitFor(() => expect(ids(store)).toEqual(['B', 'A']));
    expect(store.getState().conversations[0].status).toBe('closed');
    expect(store.getState().queueCounts).toBeNull();
  });

  it('with Realtime working, what it already brought is not asked for', async () => {
    pages([row('A', 9), row('B', 8)]);
    const store = create();
    await store.refresh();
    store.set({ realtimeConnected: true });
    vi.useFakeTimers();
    store.reconcile(pulse([{ id: 'B', updated_at: at(12) }]));
    store.onConversationEvent({ eventType: 'UPDATE', new: row('B', 12), old: {} });
    await vi.advanceTimersByTimeAsync(REALTIME_GRACE_MS);
    expect(load.changed).not.toHaveBeenCalled();
    // This one never came. It is asked for once, even if it is not given.
    for (let i = 0; i < 3; i++) {
      store.reconcile(pulse([{ id: 'A', updated_at: at(13) }]));
      await vi.advanceTimersByTimeAsync(REALTIME_GRACE_MS);
    }
    expect(load.changed).toHaveBeenCalledOnce();
  });

  it('the open thread is read again, once, when its last message never came', async () => {
    pages([row('A', 9)]);
    const store = create();
    await store.refresh();
    store.openThread('A');
    store.setMessages('A', [message('A', 1)], []);
    vi.useFakeTimers();
    const token = () => store.getState().resyncToken;
    const before = token();
    store.reconcile(pulse([{ id: 'A', updated_at: at(9), last_inbox_message_id: 'm-A-1' }]));
    await vi.advanceTimersByTimeAsync(REALTIME_GRACE_MS);
    expect(token()).toBe(before);
    for (let i = 0; i < 2; i++) {
      store.reconcile(pulse([{ id: 'A', updated_at: at(9), last_inbox_message_id: 'm-A-9' }]));
      await vi.advanceTimersByTimeAsync(REALTIME_GRACE_MS);
    }
    expect(token()).toBe(before + 1);
    // An event that was only slower than its chat's costs nothing.
    store.onConversationEvent({ eventType: 'UPDATE', new: { ...row('A', 10), last_inbox_message_id: 'm-A-10' } as Conversation, old: {} });
    store.addMessage(message('A', 10));
    await vi.advanceTimersByTimeAsync(REALTIME_GRACE_MS);
    expect(token()).toBe(before + 1);
  });
});

describe('what the agent wrote and has not been sent (MOB-002, UX-001)', () => {
  const storage = new Map<string, string>();
  beforeEach(() => {
    storage.clear();
    vi.stubGlobal(
      'sessionStorage',
      new Proxy(
        {
          getItem: (key: string) => storage.get(key) ?? null,
          setItem: (key: string, value: string) => void storage.set(key, value),
          removeItem: (key: string) => void storage.delete(key),
        },
        {
          ownKeys: () => [...storage.keys()],
          getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
        }
      )
    );
    load.pages.mockImplementation(async function* () {});
  });
  afterEach(() => vi.unstubAllGlobals());
  const open = (user = 'ana', account = 'account') =>
    new InboxStore(account, {} as SupabaseClient, user);
  const unsent = (id: string, status: Message['status'], extra = {}) =>
    ({ ...message('A', 1), id, sender_type: 'agent', status, ...extra }) as Message;

  it('a draft survives a reload, for the same person and account only', () => {
    open().setDraft('A', 'a medias');
    expect(open().draft('A')).toBe('a medias');
    expect(open('luis').draft('A')).toBe('');
    expect(open('ana', 'other').draft('A')).toBe('');
    open().setDraft('A', '');
    expect(storage.size).toBe(0);
  });

  it('signing out leaves nothing behind', () => {
    open().setDraft('A', 'a medias');
    forgetOtherWork('ana:account');
    expect(open().draft('A')).toBe('a medias');
    forgetOtherWork(null);
    expect(storage.size).toBe(0);
  });

  it('a message that failed is still there after a reload; one on its way is uncertain', () => {
    const store = open();
    store.openThread('A');
    store.addMessage(unsent('temp-1', 'failed', { failure: 'rejected' }));
    store.addMessage(unsent('temp-2', 'sending'));
    store.addMessage(unsent('temp-3', 'sending'));
    store.updateMessage('temp-3', { id: 'real', status: 'sent' }, 'A');
    const again = open();
    again.openThread('A');
    again.setMessages('A', [message('A', 0)], []);
    expect(again.thread('A').messages).toMatchObject([
      { id: 'm-A-0' },
      { id: 'temp-1', failure: 'rejected' },
      { id: 'temp-2', status: 'failed', failure: 'no_answer' },
    ]);
    again.removeMessage('A', 'temp-1');
    again.removeMessage('A', 'temp-2');
    expect(storage.size).toBe(0);
  });

  it('typing does not touch the messages (PERF-003)', () => {
    const store = open();
    store.openThread('A');
    store.setMessages('A', [message('A', 0)], []);
    const { threads } = store.getState();
    store.setDraft('A', 'h');
    expect(store.getState().threads).toBe(threads);
  });
});

describe('a thread read by pages (PERF-003)', () => {
  const page = { hasOlder: true, olderUnread: [], lastCustomerAt: null };
  const thread = (store: InstanceType<typeof InboxStore>) =>
    store.thread('A').messages.map(({ id }) => id);

  it('a late message from the part not loaded waits for its page, and is counted if unread', () => {
    const store = create();
    store.addConversation(row('A', 9));
    store.openThread('A');
    store.setMessages('A', [8, 9].map((n) => message('A', n)), [], page);
    store.onMessageEvent({ eventType: 'INSERT', new: { ...message('A', 2), inbox_unread: true } });
    store.onMessageEvent({ eventType: 'INSERT', new: message('A', 10) });
    expect(thread(store)).toEqual(['m-A-8', 'm-A-9', 'm-A-10']);
    expect(store.thread('A').olderUnread).toEqual(['m-A-2']);
    // With nothing left to read, it is simply a message out of order.
    store.addOlderMessages('A', [], false);
    store.onMessageEvent({ eventType: 'INSERT', new: message('A', 3) });
    expect(thread(store)).toEqual(['m-A-3', 'm-A-8', 'm-A-9', 'm-A-10']);
  });

  it('a newer read keeps the earlier pages and still drops what was deleted', () => {
    const store = create();
    store.openThread('A');
    store.setMessages('A', [3, 4, 5].map((n) => message('A', n)), [], page);
    store.addOlderMessages('A', [1, 2].map((n) => message('A', n)), false);
    expect(thread(store)).toEqual(['m-A-1', 'm-A-2', 'm-A-3', 'm-A-4', 'm-A-5']);
    expect(store.thread('A').hasOlder).toBe(false);
    store.setMessages('A', [3, 5].map((n) => message('A', n)), store.thread('A').messages, page);
    expect(thread(store)).toEqual(['m-A-1', 'm-A-2', 'm-A-3', 'm-A-5']);
    expect(store.thread('A').hasOlder).toBe(false);
  });
});
