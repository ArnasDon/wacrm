import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const translate = (key: string) => key;
vi.mock('next-intl', () => ({ useTranslations: () => translate, useLocale: () => 'es', useFormatter: () => ({ dateTime: (date: Date) => date.toISOString() }) }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({
    user: { id: 'agent' }, accountId: 'acct', accountRole: 'agent',
    workspacePermissions: new Set(['conversations.read', 'conversations.write']),
  }),
}));
vi.mock('@/hooks/use-presence', () => ({
  usePresence: () => ({ getPresence: () => 'offline', getRow: () => null, now: 0 }),
}));
vi.mock('@/lib/supabase/client', () => {
  const people = [
    { id: 'p1', user_id: 'agent', full_name: 'Ana', account_role: 'agent' },
    { id: 'p2', user_id: 'viewer', full_name: 'Vera', account_role: 'viewer' },
  ];
  const from = (table: string) => {
    const query: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: table === 'profiles' ? people : [], error: null }).then(resolve),
      maybeSingle: async () => ({ data: null, error: null }),
    };
    for (const method of ['select', 'eq', 'in', 'order', 'limit', 'or', 'abortSignal']) {
      query[method] = () => query;
    }
    return query;
  };
  const channel = { on: () => channel, subscribe: () => channel };
  return { createClient: () => ({ from, channel: () => channel, removeChannel: () => {} }) };
});
vi.mock('@/components/inbox/message-composer', () => ({
  MessageComposer: () => null, CHAT_MEDIA_BUCKET: 'media',
}));
vi.mock('@/components/inbox/template-picker', () => ({ TemplatePicker: () => null }));
vi.mock('@/components/inbox/ai-thread-banner', () => ({ AiThreadBanner: () => null }));
vi.mock('@/components/calls/call-actions', () => ({ CallActions: () => null }));

import { MessageThread } from '@/components/inbox/message-thread';
import type { Contact, Conversation } from '@/types';

it('the assign menu offers only people who can reply', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  const props = {
    conversation: { id: 'c', status: 'open', unread_count: 0 } as Conversation,
    contact: { id: 'k', name: 'Cliente', phone: '123' } as Contact,
    messages: [], messagesLoaded: true, loading: false, error: null, resyncToken: 0,
    onNewMessage: vi.fn(), onUpdateMessage: vi.fn(), onMessagesLoaded: vi.fn(),
    onStatusChange: vi.fn(), onAssignChange: vi.fn(), retry: vi.fn(),
  };
  render(<MessageThread {...(props as unknown as Parameters<typeof MessageThread>[0])} />);

  fireEvent.click(screen.getByRole('button', { name: 'assign' }));
  expect(await screen.findByRole('menuitem', { name: /Ana/ })).toBeInTheDocument();
  expect(screen.queryByRole('menuitem', { name: /Vera/ })).toBeNull();
});
