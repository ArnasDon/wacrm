import type { SupabaseClient } from '@supabase/supabase-js';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../messages/es.json';
import { InboxStore } from '@/lib/inbox/store';
import type { Conversation } from '@/types';

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({
    user: { id: 'me' }, account: { name: 'Acme' }, accountId: 'acct', accountRole: 'agent', profileLoading: false,
    workspacePermissions: new Set(['conversations.read', 'conversations.write']),
  }),
}));
vi.mock('@/components/contacts/contact-form', () => ({ ContactForm: () => null }));
const { ConversationList } = await import('./conversation-list');

const chat = (id: string, extra: Partial<Conversation> = {}) =>
  ({
    id, contact_id: `k-${id}`, status: 'open', unread_count: 0, last_message_text: 'hola',
    last_message_at: '2026-12-16T12:00:00Z', contact: { id: `k-${id}`, name: id, phone: '1' }, ...extra,
  }) as Conversation;
const chats = [
  chat('Propio', { assigned_agent_id: 'me', last_inbox_sender: 'customer' }),
  chat('De Ana', { assigned_agent_id: 'ana', last_inbox_sender: 'agent' }),
  chat('Libre', { last_inbox_sender: 'customer' }),
  chat('En espera', { status: 'pending', last_inbox_sender: 'agent' }),
];
// jsdom has no animations, and the scroll area waits for them.
Element.prototype.getAnimations ??= () => [];
let store: InboxStore;
const onSelect = vi.fn();
const rows = () =>
  [...screen.getByTestId('conversation-list').querySelectorAll('button[data-conversation-id]')]
    .map((row) => row.getAttribute('data-conversation-id'));

beforeEach(() => {
  sessionStorage.clear();
  store = new InboxStore('acct', {} as SupabaseClient);
  store.set({ conversations: chats, loaded: true, complete: true, hasAi: false, agents: new Map([['ana', 'Ana Ruiz'], ['me', 'Yo Mismo']]) });
  render(
    <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
      <ConversationList store={store} conversations={chats} activeConversationId="Libre" onSelect={onSelect} />
    </NextIntlClientProvider>
  );
});

describe('queues on a computer (PROD-003)', () => {
  const queue = () => screen.getByRole('button', { name: /^Colas de atención:/ });

  it.each([
    ['Mías', '1', ['Propio']],
    ['Sin asignar', '2', ['Libre', 'En espera']],
    ['Equipo', '1', ['De Ana']],
  ])('%s is two clicks away, with its count', async (name, count, expected) => {
    expect(queue().closest('.lg\\:hidden')).toBeNull();
    fireEvent.click(queue());
    const option = await screen.findByRole('menuitemradio', { name: new RegExp(`^${name}`) });
    expect(option).toHaveTextContent(count);
    fireEvent.click(option);
    expect(rows()).toEqual(expected);
    // The control always says what is being hidden.
    expect(queue()).toHaveTextContent(name);
  });

  it('unanswered and the order are there too', () => {
    const unreplied = screen.getByRole('switch', { name: 'Sin responder' });
    expect(unreplied.closest('.lg\\:hidden')).toBeNull();
    fireEvent.click(unreplied);
    expect(rows()).toEqual(['Propio', 'Libre']);
    fireEvent.click(screen.getByRole('button', { name: 'Más recientes' }));
    expect(rows()).toEqual(['Libre', 'Propio']);
  });

  it('each row says who has it', () => {
    const row = document.querySelector<HTMLElement>('button[data-conversation-id="De Ana"]')!;
    expect(within(row).getAllByRole('img', { name: 'Asignada a Ana Ruiz' }).length).toBeGreaterThan(0);
  });
});

it('a filter chosen on a wide screen is still in sight on a phone', () => {
  expect(screen.queryByRole('button', { name: 'Pendientes', pressed: true })).toBeNull();
  store.setView({ filter: 'pending' });
  return screen.findByRole('button', { name: 'Pendientes', pressed: true });
});

it('the search field is 16 px with a touch keyboard (MOB-005)', () => {
  const { classList } = screen.getByRole('textbox');
  expect(classList).toContain('text-base');
  expect([...classList].filter((name) => /(^|:)text-sm$/.test(name) && !name.startsWith('file:'))).toEqual(['lg:pointer-fine:text-sm']);
});

it('the state and the open chat do not depend on colour (A11Y-006)', () => {
  const open = document.querySelector<HTMLElement>('button[data-conversation-id="Libre"]')!;
  expect(open).toHaveAttribute('aria-current', 'true');
  expect(within(open).getByRole('img', { name: 'Abierta' })).toBeInTheDocument();
});

it('tells apart opening with the keyboard, to take the focus along', () => {
  const row = document.querySelector<HTMLElement>('button[data-conversation-id="Propio"]')!;
  fireEvent.click(row, { detail: 1 });
  fireEvent.click(row, { detail: 0 });
  expect(onSelect.mock.calls.map(([, byKeyboard]) => byKeyboard)).toEqual([false, true]);
});

describe('when not every chat fits here (SCALE-002)', () => {
  it('the queues and the companies are those of the whole account', async () => {
    act(() => store.set({ queueCounts: { all: 10_000, mine: 40, unassigned: 9000, ai: 7, team: 960 }, companies: ['Acme', 'Zeta'] }));
    const queue = screen.getByRole('button', { name: 'Colas de atención: Todas 10000' });
    fireEvent.click(queue);
    expect(await screen.findByRole('menuitemradio', { name: /^Equipo/ })).toHaveTextContent('960');
    // Without an assistant that answers there is no queue of its own.
    expect(screen.getByRole('menuitemradio', { name: /^Agentes IA/ })).toHaveTextContent('0');
    fireEvent.click(screen.getByRole('button', { name: 'Empresa', hidden: true }));
    expect(await screen.findByRole('menuitem', { name: 'Zeta' })).toBeInTheDocument();
  });

  it('a search that could not reach the server says so, and can be tried again', () => {
    const loadMore = vi.spyOn(store, 'loadMore').mockImplementation(() => {});
    act(() => {
      store.setView({ search: 'nadie' });
      store.set({ moreFailed: true });
    });
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudieron cargar las conversaciones');
    expect(screen.queryByText('No se encontraron conversaciones')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(loadMore).toHaveBeenCalledOnce();
  });
});
