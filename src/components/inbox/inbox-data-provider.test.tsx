import { render, waitFor } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { InboxStore } from '@/lib/inbox/store';

const auth = vi.hoisted(() => ({
  user: { id: 'ana' } as { id: string } | null,
  accountId: 'acct' as string | null,
  loading: false,
}));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/use-workspace-permissions', () => ({
  useWorkspacePermissions: () => ({ can: () => true, loading: false }),
}));
vi.mock('@/hooks/use-realtime', () => ({ useRealtime: () => ({ isConnected: true }) }));
vi.mock('next/navigation', () => ({ usePathname: () => '/inbox' }));
vi.mock('@/lib/inbox/load-conversations', () => ({
  conversationPages: async function* () {
    yield [];
  },
  changedConversations: async () => [],
}));
vi.mock('@/lib/supabase/client', () => {
  const query: Record<string, unknown> = {
    then: (done: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(done),
  };
  for (const name of ['select', 'eq', 'order', 'abortSignal']) query[name] = () => query;
  return { createClient: () => ({ from: () => query, rpc: () => query }) };
});
const { InboxDataProvider, useInboxStore } = await import('./inbox-data-provider');

let store: InboxStore | null;
const Probe = () => {
  const current = useInboxStore();
  useLayoutEffect(() => {
    store = current;
  }, [current]);
  return null;
};
const App = () => (
  <InboxDataProvider>
    <Probe />
  </InboxDataProvider>
);

beforeEach(() => {
  sessionStorage.clear();
  Object.assign(auth, { user: { id: 'ana' }, accountId: 'acct', loading: false });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
});

it.each([
  ['active', true],
  ['inhibited', false],
  ['off', false],
])('the list shows the AI only while it answers: %s', async (state, shown) => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    url === '/api/ai/status' ? Response.json({ state }) : Response.json({ configured: true, is_active: true, auto_reply_enabled: true })
  ));
  render(<App />);
  await waitFor(() => expect(store!.getState().whatsappConnected).not.toBeNull());
  await waitFor(() => expect(store!.getState().hasAi).toBe(shown));
});

it('drafts last until the session ends, not while it is being checked', () => {
  const view = render(<App />);
  store!.setDraft('A', 'a medias');
  const kept = () => Object.keys(sessionStorage).filter((key) => key.includes('drafts'));
  expect(kept()).toHaveLength(1);
  Object.assign(auth, { accountId: null, loading: true });
  view.rerender(<App />);
  expect(kept()).toHaveLength(1);
  Object.assign(auth, { user: null, loading: false });
  view.rerender(<App />);
  expect(kept()).toEqual([]);
});

it('another person on the same tab finds nothing', () => {
  const view = render(<App />);
  store!.setDraft('A', 'a medias');
  Object.assign(auth, { user: { id: 'luis' } });
  view.rerender(<App />);
  expect(store!.draft('A')).toBe('');
  expect(sessionStorage.length).toBe(0);
});
