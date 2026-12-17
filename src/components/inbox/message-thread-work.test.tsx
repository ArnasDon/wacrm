// The thread as a place to work: typing, sending, what comes in, and what it
// says about who answers. message-thread.test.tsx covers loading and scroll.
import type { SupabaseClient } from '@supabase/supabase-js';
import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../messages/es.json';
import type { Contact, Conversation, Message } from '@/types';
import { useInboxMessages } from '@/hooks/use-inbox-messages';
import { InboxStore } from '@/lib/inbox/store';

const db = vi.hoisted(() => ({
  messages: [] as unknown[],
  filters: [] as string[],
  automation: null as { id: string; name: string } | null,
  send: vi.fn(),
  bubbles: vi.fn(),
  queue: { add: vi.fn() },
  removeFile: vi.fn(async () => {}),
}));
vi.mock('@/lib/storage/upload-media', () => ({
  MEDIA_MAX_BYTES_BY_KIND: { document: 1_000_000 },
  uploadAccountMedia: async () => ({ publicUrl: 'https://files.test/pedido.pdf', path: 'acct/pedido.pdf' }),
  deleteAccountMedia: db.removeFile,
}));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({
    user: { id: 'me' }, accountId: 'acct', accountRole: 'agent', profileLoading: false,
    workspacePermissions: new Set(['conversations.read', 'conversations.write', 'contacts.read']),
  }),
}));
const now = Date.parse('2026-12-16T15:00:00Z');
vi.mock('@/hooks/use-presence', () => ({
  usePresence: () => ({ getPresence: () => 'offline', getRow: () => null, now }),
}));
vi.mock('./inbox-read-provider', () => ({ useInboxReadQueue: () => db.queue }));
vi.mock('@/components/calls/call-actions', () => ({ CallActions: () => null }));
vi.mock('./ai-thread-banner', () => ({ AiThreadBanner: () => null }));
vi.mock('./template-picker', () => ({ TemplatePicker: () => null }));
vi.mock('./quick-reply-picker', () => ({ QuickReplyPicker: () => null }));
vi.mock('./message-bubble', async (original) => {
  const { MessageBubble } = await original<typeof import('./message-bubble')>();
  return {
    MessageBubble: (props: Parameters<typeof MessageBubble>[0]) => {
      db.bubbles(props.message.id);
      return <MessageBubble {...props} />;
    },
  };
});
vi.mock('@/lib/supabase/client', () => {
  /** Enough of PostgREST to read a thread by pages. */
  const from = (table: string) => {
    let rows = (table === 'messages' ? db.messages : []) as Message[];
    let limit = Infinity;
    const query: Record<string, unknown> = {
      eq: (key: keyof Message, value: unknown) => {
        rows = rows.filter((row) => row[key] === value);
        return query;
      },
      gt: (key: 'created_at', value: string) => {
        rows = rows.filter((row) => row[key] > value);
        return query;
      },
      in: (_key: string, ids: string[]) => {
        rows = rows.filter((row) => ids.includes(row.id));
        return query;
      },
      or: (filter: string) => {
        db.filters.push(filter);
        const at = /created_at\.lt\.([^,]+)/.exec(filter)![1];
        rows = rows.filter((row) => row.created_at < at);
        return query;
      },
      limit: (count: number) => {
        limit = count;
        return query;
      },
      then: (done: (value: unknown) => unknown) =>
        Promise.resolve({
          data: rows.toSorted((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit),
          error: null,
        }).then(done),
    };
    for (const name of ['select', 'order', 'abortSignal']) query[name] = () => query;
    return query;
  };
  const channel = { on: () => channel, subscribe: () => channel };
  return { createClient: () => ({ from, channel: () => channel, removeChannel: () => {} }) };
});

const { MessageThread } = await import('./message-thread');

const row = (n: number, extra: Partial<Message> = {}): Message => ({
  id: `m${n}`, conversation_id: 'A', sender_type: 'customer', content_type: 'text',
  content_text: `texto ${n}`, status: 'delivered', inbox_unread: false,
  created_at: new Date(Date.parse('2026-12-16T10:00:00Z') + n * 1000).toISOString(), ...extra,
});
let store: InboxStore;
const bruno = { id: 'k', name: 'Bruno', phone: '51900' } as Contact;
function Harness({ contact = bruno }: { contact?: Contact }) {
  const [token] = useState(0);
  const state = useInboxMessages(store, 'A');
  return (
    <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
      <MessageThread
        conversation={{ id: 'A', status: 'open', unread_count: 0 } as Conversation}
        contact={contact} {...state} resyncToken={token}
        onStatusChange={vi.fn()} onAssignChange={vi.fn()} onBack={vi.fn()}
      />
    </NextIntlClientProvider>
  );
}
const rendered = () =>
  [...document.querySelectorAll<HTMLElement>('[data-message-id]')].map((node) => node.dataset.messageId);
const field = () => document.querySelector<HTMLTextAreaElement>('[data-composer-input]')!;
async function open(messages: Message[], contact?: Contact) {
  db.messages = messages;
  const view = render(<Harness contact={contact} />);
  await waitFor(() => expect(field()).toBeEnabled());
  await act(async () => {});
  return view;
}
async function write(text: string) {
  fireEvent.change(field(), { target: { value: text } });
  await act(async () => fireEvent.keyDown(field(), { key: 'Enter' }));
}

beforeEach(() => {
  sessionStorage.clear();
  store = new InboxStore('acct', {} as SupabaseClient, 'me');
  Object.assign(db, { messages: [], filters: [], automation: null });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/whatsapp/send') return db.send();
    if (url.startsWith('/api/ai/config'))
      return Response.json({ configured: true, is_active: true, auto_reply_enabled: true });
    if (url.startsWith('/api/ai/status'))
      return Response.json({ state: db.automation ? 'inhibited' : 'active', reason: null, source: null, automation: db.automation, resumesAt: null, last: null });
    return Response.json({});
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a long thread (PERF-003)', () => {
  const long = Array.from({ length: 250 }, (_, n) => row(n));

  it('opens with the newest page, and reads the earlier ones on demand', async () => {
    await open(long);
    expect(rendered()).toHaveLength(100);
    expect(rendered().at(-1)).toBe('m249');
    expect(db.filters).toEqual([]);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Ver mensajes anteriores' })));
    expect(rendered()).toHaveLength(200);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Ver mensajes anteriores' })));
    expect(rendered()).toEqual(long.map(({ id }) => id));
    expect(screen.queryByRole('button', { name: 'Ver mensajes anteriores' })).toBeNull();
  });

  it('reads them by itself on getting near the top', async () => {
    await open(long);
    const thread = screen.getByTestId('message-thread');
    Object.defineProperty(thread, 'scrollHeight', { configurable: true, value: 9000 });
    await act(async () => {
      thread.scrollTop = 300;
      fireEvent.scroll(thread);
    });
    expect(rendered()).toHaveLength(200);
  });

  it('typing renders no bubble', async () => {
    await open(long);
    db.bubbles.mockClear();
    fireEvent.change(field(), { target: { value: 'h' } });
    fireEvent.change(field(), { target: { value: 'ho' } });
    expect(field()).toHaveValue('ho');
    expect(db.bubbles).not.toHaveBeenCalled();
  });

  it('a new message renders only its own bubble', async () => {
    await open(long);
    db.bubbles.mockClear();
    act(() => store.addMessage(row(300)));
    expect(new Set(db.bubbles.mock.calls.flat())).toEqual(new Set(['m249', 'm300']));
  });

  it('shows a quote of a message that is not loaded', async () => {
    await open([...long.slice(0, 249), row(249, { reply_to_message_id: 'm3' })]);
    expect(await screen.findByText('texto 3')).toBeVisible();
  });

  it('reading the end also reads the unread ones before the page', async () => {
    await open(Array.from({ length: 130 }, (_, n) => row(n, { inbox_unread: true })));
    expect(db.queue.add).not.toHaveBeenCalledWith('A', expect.arrayContaining(['m0']));
    act(() => store.acknowledgeMessages('A', rendered() as string[]));
    const ids = db.queue.add.mock.calls.at(-1)![1] as string[];
    expect(ids.toSorted()).toEqual(Array.from({ length: 30 }, (_, n) => `m${n}`).toSorted());
  });

  it('reads them too when they were brought on screen before the end was read', async () => {
    await open(Array.from({ length: 130 }, (_, n) => row(n, { inbox_unread: true })));
    const newest = rendered() as string[];
    fireEvent.scroll(screen.getByTestId('message-thread'));
    await waitFor(() => expect(rendered()).toHaveLength(130));
    db.queue.add.mockClear();
    act(() => store.acknowledgeMessages('A', newest));
    expect((db.queue.add.mock.calls.at(-1)![1] as string[]).toSorted())
      .toEqual(Array.from({ length: 30 }, (_, n) => `m${n}`).toSorted());
  });

  it('knows the 24-hour window even if the customer wrote before the page', async () => {
    await open([row(0), ...Array.from({ length: 120 }, (_, n) => row(n + 1, { sender_type: 'agent' }))]);
    expect(field()).toBeEnabled();
    expect(screen.getAllByTestId('session-timer')[0]).toHaveTextContent('quedan 19 h');
  });
});

describe('sending (UX-001)', () => {
  it('a message that fails keeps its text and goes out with one tap', async () => {
    await open([row(1)]);
    db.send.mockResolvedValueOnce(Response.json({ error: 'Meta API error: boom' }, { status: 502 }));
    await write('pedido largo');
    expect(field()).toHaveValue('');
    expect(screen.getByText('No entregado')).toBeVisible();
    db.send.mockResolvedValueOnce(Response.json({ message_id: 'real' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Reintentar' })));
    expect(rendered()).toEqual(['m1', 'real']);
    expect(screen.queryByText('No entregado')).toBeNull();
    const bodies = vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/whatsapp/send').map(([, init]) => init!.body);
    expect(bodies[1]).toBe(bodies[0]);
  });

  it('after a broken connection, one that was stored is not sent again', async () => {
    await open([row(1)]);
    db.send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await write('una sola vez');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    db.messages.push(row(5, { id: 'stored', sender_type: 'agent', sender_id: 'me', content_text: 'una sola vez', status: 'sent' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Reintentar' })));
    await waitFor(() => expect(rendered()).toEqual(['m1', 'stored']));
    expect(db.send).toHaveBeenCalledTimes(1);
  });

  it('the same with this clock ahead: what was sent before carries the date of the database', async () => {
    await open([row(1)]);
    const stored = (n: number, text: string) =>
      row(n, { id: text, sender_type: 'agent', sender_id: 'me', content_text: text, status: 'sent' });
    db.send.mockResolvedValueOnce(Response.json({ message_id: 'uno', created_at: row(5).created_at }));
    await write('uno');
    db.send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await write('dos');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    db.messages.push(stored(5, 'uno'), stored(6, 'dos'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Reintentar' })));
    await waitFor(() => expect(rendered()).toEqual(['m1', 'uno', 'dos']));
    expect(db.send).toHaveBeenCalledTimes(2);
  });

  it('nor does editing it bring back the text of one that was stored', async () => {
    await open([row(1)]);
    db.send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await write('una sola vez');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    db.messages.push(row(5, { id: 'stored', sender_type: 'agent', sender_id: 'me', content_text: 'una sola vez', status: 'sent' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Editar' })));
    await waitFor(() => expect(rendered()).toEqual(['m1', 'stored']));
    expect(field()).toHaveValue('');
  });

  it('says in this language why the server refused it (UX-010)', async () => {
    await open([row(1)]);
    db.send.mockResolvedValueOnce(Response.json(
      { error: 'WhatsApp not configured. Please set up your WhatsApp integration first.', code: 'whatsapp_not_configured' },
      { status: 400 },
    ));
    await write('hola');
    expect(screen.getByText(/WhatsApp no está conectado/)).toBeVisible();
    expect(screen.queryByText(/not configured/)).toBeNull();
  });

  it('an unconfirmed one is not a failure and offers no direct retry', async () => {
    await open([row(1)]);
    db.send.mockResolvedValueOnce(Response.json({ error: 'not confirmed' }, { status: 504 }));
    await write('quizá llegó');
    expect(screen.getByText(/Sin confirmar\. Comprueba/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
  });

  it.each([
    ['stays if it may have been delivered', false, () => Response.json({ error: 'not confirmed' }, { status: 504 })],
    ['stays if nobody answered', false, () => Promise.reject(new TypeError('Failed to fetch'))],
    ['goes if it was refused for certain', true, () => Response.json({ error: 'no' }, { status: 400 })],
  ])('discarding a message with a file: the file %s', async (_name, deleted, answer) => {
    await open([row(1)]);
    db.send.mockImplementationOnce(answer);
    const picker = document.querySelector('input[type="file"][accept*="pdf"]')!;
    await act(async () => fireEvent.change(picker, {
      target: { files: [new File(['x'], 'pedido.pdf', { type: 'application/pdf' })] },
    }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Enviar' })));
    // Trying again needs it, so it stays until the message is discarded.
    expect(db.removeFile).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Descartar' })));
    expect(db.removeFile).toHaveBeenCalledTimes(deleted ? 1 : 0);
  });

  it('editing puts the text back over what was being written', async () => {
    await open([row(1)]);
    db.send.mockResolvedValueOnce(Response.json({ error: 'no' }, { status: 400 }));
    await write('con un error');
    fireEvent.change(field(), { target: { value: 'otra cosa' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Editar' })));
    expect(field()).toHaveValue('con un error\notra cosa');
    expect(rendered()).toEqual(['m1']);
  });
});

describe('for who listens instead of looking (A11Y-006)', () => {
  it('a message that comes in is announced once, with its author; the history and own ones are not', async () => {
    await open([row(1)]);
    const log = screen.getByTestId('message-log');
    expect(log).toBeEmptyDOMElement();
    act(() => store.addMessage(row(50, { content_text: 'ya llegué' })));
    expect(within(log).getAllByText('Bruno: ya llegué')).toHaveLength(1);
    act(() => store.updateMessage('m50', { inbox_unread: true }));
    act(() => store.addMessage(row(51, { sender_type: 'agent', sender_id: 'me', content_text: 'voy' })));
    act(() => store.addOlderMessages('A', [row(0)], false));
    expect(log.childElementCount).toBe(1);
  });
});

describe('with the keyboard (A11Y-014)', () => {
  it('the thread is one stop: arrows go between messages and through their actions', async () => {
    await open([row(1), row(2), row(3)]);
    const stops = () => document.querySelectorAll('[data-message-id][tabindex="0"]');
    expect(stops()).toHaveLength(1);
    const messages = document.querySelectorAll<HTMLElement>('[data-message-id]');
    act(() => messages[2].focus());
    fireEvent.keyDown(messages[2], { key: 'ArrowUp' });
    expect(messages[1]).toHaveFocus();
    expect(stops()).toHaveLength(1);
    fireEvent.keyDown(messages[1], { key: 'ArrowRight' });
    expect(within(messages[1]).getByRole('button', { name: 'Reaccionar' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(within(messages[1]).getByRole('button', { name: 'Responder' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(messages[1]).toHaveFocus();
  });

  it('«Ir a responder» goes straight to the field', async () => {
    await open([row(1)]);
    fireEvent.click(screen.getByRole('button', { name: 'Ir a responder' }));
    expect(field()).toHaveFocus();
  });
});

describe('who answers', () => {
  const owner = () => document.querySelector('button[aria-haspopup="menu"] span.truncate')!;

  it('the AI, when the server says so', async () => {
    await open([row(1)]);
    await waitFor(() => expect(owner()).toHaveTextContent('Asistente IA'));
  });

  it('not the AI while an automation keeps it quiet', async () => {
    db.automation = { id: 'a', name: 'Bienvenida' };
    await open([row(1)]);
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/ai/status'), expect.anything()));
    await act(async () => {});
    expect(owner()).toHaveTextContent('Sin asignar');
    expect(screen.queryByText('Asistente IA')).toBeNull();
  });
});

it('a contact without a phone says so before anyone writes', async () => {
  await open([row(1)], { id: 'k', name: 'Bruno', phone: '' } as Contact);
  expect(screen.getAllByText('Sin teléfono').length).toBeGreaterThan(0);
  expect(screen.getByText(/todavía no se le puede responder/)).toBeVisible();
  expect(field()).toHaveAccessibleDescription(/todavía no se le puede responder/);
});
