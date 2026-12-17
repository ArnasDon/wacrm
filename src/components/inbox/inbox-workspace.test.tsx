import { useEffect } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Conversation, Message } from '@/types';

const mocks = vi.hoisted(() => ({
  routeId: 'A',
  resolve: vi.fn(),
  translate: (key: string) => key,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => `/inbox/${mocks.routeId}`,
}));
vi.mock('@/lib/inbox/resolve-conversation', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/inbox/resolve-conversation')>(),
  resolveConversation: mocks.resolve,
}));
vi.mock('next-intl', () => ({ useTranslations: () => mocks.translate }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: { getSession: async () => ({ data: { session: null } }) },
  }),
}));
vi.mock('@/lib/inbox/load-conversations', () => ({
  conversationPages: async function* () {
    yield conversations;
  },
  changedConversations: async () => [],
}));
vi.mock('@/hooks/use-can', () => ({ useCan: () => false }));
const conversations = ['A', 'B'].map((id) => ({
  id,
  status: 'open',
  unread_count: 0,
  contact: { id: `contact-${id}`, name: `Cliente ${id}`, phone: '123' },
})) as Conversation[];
const row = (id: string, conversationId: string): Message => ({
  id,
  conversation_id: conversationId,
  sender_type: 'customer',
  content_type: 'text',
  content_text: id,
  status: 'delivered',
  created_at: '2026-10-06T12:00:00Z',
});
vi.mock('@/components/inbox/conversation-list', () => ({
  ConversationList: ({
    onSelect,
  }: {
    onSelect: (conversation: Conversation) => void;
  }) => (
    <button onClick={() => onSelect(conversations[1])}>select B</button>
  ),
}));
vi.mock('@/components/inbox/contact-sidebar', () => ({
  ContactSidebar: () => null,
}));
vi.mock('@/components/inbox/message-thread', () => ({
  MessageThread: ({
    conversation,
    messages,
    messagesLoaded,
    onMessagesLoaded,
    onNewMessage,
    onBack,
    initialLookupError, onRefresh,
  }: {
    conversation: Conversation | null;
    messages: Message[];
    messagesLoaded: boolean;
    onMessagesLoaded: (
      id: string,
      rows: Message[],
      baseline: Message[]
    ) => void;
    onNewMessage: (message: Message) => void;
    onBack: () => void;
    initialLookupError?: boolean;
    onRefresh?: () => void;
  }) => {
    const id = conversation?.id;
    useEffect(() => {
      if (id)
        void Promise.resolve().then(() =>
          onMessagesLoaded(id, [row(`message ${id}`, id)], [])
        );
    }, [id, onMessagesLoaded]);
    return (
      <div>
        <p>{conversation?.contact?.name}</p>
        {messagesLoaded ? (
          messages.map((message) => (
            <p key={message.id}>{message.content_text}</p>
          ))
        ) : (
          initialLookupError ? <><p role="alert">lookup error</p><button onClick={onRefresh}>retry lookup</button></> : <p>initial loading</p>
        )}
        <button onClick={onBack}>close</button>
        <button
          onClick={() =>
            onNewMessage({ ...row('temp-send', id!), status: 'sending' })
          }
        >
          pending
        </button>
      </div>
    );
  },
}));

const { InboxWorkspace } = await import('./inbox-workspace');
const { InboxStore } = await import('@/lib/inbox/store');
let store: InstanceType<typeof InboxStore>;
const InboxPage = () => <InboxWorkspace store={store} />;
beforeEach(async () => {
  mocks.routeId = 'A';
  window.history.replaceState(null, '', '/inbox/A');
  store = new InboxStore('account', {} as SupabaseClient);
  await store.refresh();
});

it.each(['select B', 'close'])(
  'keeps the current messages until the route commits after %s',
  async (action) => {
    render(<InboxPage />);
    expect(await screen.findByText('message A')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: action }));
    expect(window.location.pathname).toBe(
      action === 'close' ? '/inbox' : '/inbox/B'
    );
    expect(screen.getByText('message A')).toBeVisible();
    expect(screen.queryByText('initial loading')).toBeNull();
  }
);

it('never pairs the next contact with the previous messages during a committed navigation', async () => {
  const view = render(<InboxPage />);
  await screen.findByText('message A');
  fireEvent.click(screen.getByRole('button', { name: 'select B' }));
  mocks.routeId = 'B';
  view.rerender(<InboxPage />);
  expect(screen.getByText('Cliente B')).toBeVisible();
  expect(screen.queryByText('message A')).toBeNull();
  expect(screen.getByText('initial loading')).toBeVisible();
  expect(await screen.findByText('message B')).toBeVisible();
});

it('an incoming customer message does not delete a pending send', async () => {
  render(<InboxPage />);
  await screen.findByText('message A');
  fireEvent.click(screen.getByRole('button', { name: 'pending' }));
  act(() =>
    store.onMessageEvent({
      eventType: 'INSERT',
      new: row('live customer', 'A'),
    })
  );
  expect(screen.getByText('temp-send')).toBeVisible();
  expect(screen.getByText('live customer')).toBeVisible();
});

it('shows a retryable error when deep-link metadata fails, then recovers without leaving the Inbox', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const id = '00000000-0000-4000-8000-000000000099';
  mocks.routeId = id;
  mocks.resolve.mockResolvedValueOnce({ status: 'error', message: 'offline' });
  render(<InboxPage />);
  expect(await screen.findByRole('alert')).toHaveTextContent('lookup error');
  mocks.resolve.mockResolvedValueOnce({ status: 'ok', conversation: { ...conversations[0], id } });
  fireEvent.click(screen.getByRole('button', { name: 'retry lookup' }));
  expect(await screen.findByText(`message ${id}`)).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  log.mockRestore();
});

it('shows the same list and thread at once after leaving the inbox and returning', async () => {
  const first = render(<InboxPage />);
  expect(await screen.findByText('message A')).toBeVisible();
  first.unmount();
  act(() =>
    store.onMessageEvent({ eventType: 'INSERT', new: row('while away', 'A') })
  );
  render(<InboxPage />);
  expect(screen.getByText('Cliente A')).toBeVisible();
  expect(screen.getByText('message A')).toBeVisible();
  expect(screen.getByText('while away')).toBeVisible();
  expect(screen.queryByText('initial loading')).toBeNull();
});

it('opens a chat without asking the server, and says when there is no connection (MOB-002)', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  render(<InboxPage />);
  await screen.findByText('message A');
  expect(screen.queryByText('offline')).toBeNull();
  online.mockReturnValue(false);
  act(() => void window.dispatchEvent(new Event('offline')));
  expect(screen.getByText('offline')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'select B' }));
  expect(window.location.pathname).toBe('/inbox/B');
  expect(request).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  act(() => void window.dispatchEvent(new Event('online')));
  expect(screen.queryByText('offline')).toBeNull();
  vi.unstubAllGlobals();
  online.mockRestore();
});
