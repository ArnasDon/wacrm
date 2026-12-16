import { useState, type ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  user: { id: 'user' } as { id: string } | null,
  accountId: 'A' as string | null,
  loading: false,
  canRead: true,
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/hooks/use-workspace-permissions', () => ({
  useWorkspacePermissions: () => ({ can: () => auth.canRead, loading: false }),
}));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/use-realtime', () => ({
  useRealtime: () => ({ isConnected: true }),
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/inbox' }));
vi.mock('@/lib/inbox/load-conversations', () => ({
  conversationPages: async function* () {
    yield [];
  },
  changedConversations: async () => [],
}));
vi.mock('@/lib/supabase/client', () => {
  const query: Record<string, unknown> = {
    then: (done: (value: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(done),
  };
  for (const name of ['select', 'eq', 'order', 'abortSignal'])
    query[name] = () => query;
  return { createClient: () => ({ from: () => query, rpc: () => query }) };
});
vi.mock('@/components/inbox/inbox-workspace', () => ({
  InboxWorkspace: () => {
    const [count, setCount] = useState(0);
    return (
      <button onClick={() => setCount((n) => n + 1)}>workspace {count}</button>
    );
  },
}));
const { default: Layout } = await import('./layout');
const { InboxDataProvider } = await import(
  '@/components/inbox/inbox-data-provider'
);
const InboxLayout = ({ children }: { children: ReactNode }) => (
  <InboxDataProvider>
    <Layout>{children}</Layout>
  </InboxDataProvider>
);
beforeEach(() => {
  auth.user = { id: 'user' };
  auth.accountId = 'A';
  auth.loading = false;
  auth.canRead = true;
});

it('preserves the workspace when the route child or transient auth state changes', () => {
  const view = render(
    <InboxLayout>
      <div>A</div>
    </InboxLayout>
  );
  fireEvent.click(screen.getByText('workspace 0'));
  const workspace = screen.getByText('workspace 1');
  view.rerender(
    <InboxLayout>
      <div>B</div>
    </InboxLayout>
  );
  expect(screen.getByText('workspace 1')).toBe(workspace);
  auth.accountId = null;
  auth.loading = true;
  view.rerender(
    <InboxLayout>
      <div>C</div>
    </InboxLayout>
  );
  expect(screen.getByText('workspace 1')).toBe(workspace);
});

it('discards private state on account changes and confirmed sign-out', () => {
  const view = render(<InboxLayout>{null}</InboxLayout>);
  fireEvent.click(screen.getByText('workspace 0'));
  auth.accountId = 'B';
  view.rerender(<InboxLayout>{null}</InboxLayout>);
  expect(screen.getByText('workspace 0')).toBeVisible();
  auth.user = null;
  view.rerender(<InboxLayout>{null}</InboxLayout>);
  expect(screen.queryByText('workspace 0')).toBeNull();
  auth.user = { id: 'another' };
  view.rerender(<InboxLayout>{null}</InboxLayout>);
  expect(screen.getByText('workspace 0')).toBeVisible();
});

it('does not expose the previous user cache while the next user profile is still loading', () => {
  const view = render(<InboxLayout>{null}</InboxLayout>);
  fireEvent.click(screen.getByText('workspace 0'));
  auth.user = { id: 'next-user' };
  auth.accountId = null;
  auth.loading = true;
  view.rerender(<InboxLayout>{null}</InboxLayout>);
  expect(screen.queryByText('workspace 1')).toBeNull();
  auth.accountId = 'next-account';
  view.rerender(<InboxLayout>{null}</InboxLayout>);
  expect(screen.getByText('workspace 0')).toBeVisible();
});

it('unmounts the inbox when conversation access is revoked', () => {
  const view = render(<InboxLayout>{null}</InboxLayout>);
  expect(screen.getByText('workspace 0')).toBeVisible();
  auth.canRead = false;
  view.rerender(<InboxLayout>{null}</InboxLayout>);
  expect(screen.queryByText('workspace 0')).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('denied');
});
