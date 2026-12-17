import type { ReactNode } from 'react';
import { act, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Contact } from '@/types';
const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  signals: [] as AbortSignal[],
  summary: vi.fn(),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => 'es',
  useFormatter: () => ({ dateTime: () => '14 oct 2026' }),
}));
vi.mock('@/components/ui/scroll-area', () => ({
  ScrollArea: ({
    children,
    className,
  }: {
    children: ReactNode;
    className?: string;
  }) => (
    <div data-testid="contact-scroll" className={className}>
      {children}
    </div>
  ),
}));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ accountId: 'account', isViewer: false }),
}));
vi.mock('@/hooks/use-ai-summary-note', () => ({
  useAiSummaryNote: mocks.summary,
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: (table: string) => {
      let id: string;
      const query = {
        select: () => query,
        eq: (_: string, value: string) => {
          id = value;
          return query;
        },
        order: () => query,
        abortSignal: (signal: AbortSignal) => {
          mocks.signals.push(signal);
          return query;
        },
        then: (
          yes: (value: unknown) => unknown,
          no: (error: unknown) => unknown
        ) => mocks.query(table, id).then(yes, no),
      };
      return query;
    },
  }),
}));
const { ContactSidebar } = await import('./contact-sidebar');
const contact = (id: string) =>
  ({ id, name: `Cliente ${id}`, phone: '123' }) as Contact;
const note = (id: string) => ({
  id,
  note_text: `Nota ${id}`,
  created_at: '2026-10-14T12:00:00Z',
});
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  mocks.query.mockReset();
  mocks.signals = [];
  mocks.summary.mockReset().mockReturnValue({ note: null, loading: false });
});

it('keeps the panel mounted and never shows the previous contact data during a slow lookup', async () => {
  const lateA = deferred(),
    readyB = deferred();
  mocks.query.mockImplementation(async (table: string, id: string) => {
    await (id === 'A' ? lateA.promise : readyB.promise);
    return { data: table === 'contact_notes' ? [note(id)] : [], error: null };
  });
  const view = render(
    <ContactSidebar contact={contact('A')} conversationId="A" />
  );
  const panel = screen.getByTestId('contact-panel');
  view.rerender(<ContactSidebar contact={contact('B')} conversationId="B" />);
  expect(screen.getByTestId('contact-panel')).toBe(panel);
  expect(screen.getByText('Cliente B')).toBeVisible();
  expect(screen.getByTestId('contact-skeleton')).toBeVisible();
  expect(mocks.signals.slice(0, 4).every((signal) => signal.aborted)).toBe(
    true
  );
  await act(async () => lateA.resolve());
  expect(screen.queryByText('Nota A')).toBeNull();
  await act(async () => readyB.resolve());
  expect(screen.getByText('Nota B')).toBeVisible();
  expect(screen.queryByText('Nota A')).toBeNull();
});

it('removes loaded notes and note drafts immediately when selecting a different contact', async () => {
  const next = deferred();
  mocks.query.mockImplementation(async (table: string, id: string) => {
    if (id === 'B') await next.promise;
    return { data: table === 'contact_notes' ? [note(id)] : [], error: null };
  });
  const view = render(
    <ContactSidebar contact={contact('A')} conversationId="A" />
  );
  expect(await screen.findByText('Nota A')).toBeVisible();
  view.rerender(<ContactSidebar contact={contact('B')} conversationId="B" />);
  expect(screen.queryByText('Nota A')).toBeNull();
  expect(screen.getByTestId('contact-skeleton')).toBeVisible();
  await act(async () => next.resolve());
  expect(screen.getByText('Nota B')).toBeVisible();
});

it('shows the protected summary beside manual notes and names an unreadable PDF', async () => {
  const updated_at = '2026-10-14T12:00:00Z';
  mocks.summary.mockReturnValue({
    note: {
      note_text: 'Acordaron diez unidades.',
      unreadable_attachments: ['cotización.pdf'],
      updated_at,
    },
    loading: false,
  });
  mocks.query.mockImplementation(async (table: string, id: string) => ({
    data: table === 'contact_notes' ? [note(id)] : [],
    error: null,
  }));
  render(<ContactSidebar contact={contact('A')} conversationId="A" />);
  const card = await screen.findByRole('article');
  expect(within(card).getByText('Acordaron diez unidades.')).toBeVisible();
  expect(within(card).getByText('cotización.pdf')).toBeVisible();
  expect(within(card).queryByRole('button')).toBeNull();
  expect(screen.getByText('Nota A')).toBeVisible();
});

it('deja que el panel haga scroll cuando su contenido no cabe', async () => {
  mocks.query.mockResolvedValue({ data: [], error: null });
  render(<ContactSidebar contact={contact('A')} conversationId="A" />);
  // En una columna flex, sin min-h-0 la zona crece con el contenido y no
  // aparece la barra: un resumen largo dejaba fuera de vista lo de abajo.
  expect(screen.getByTestId('contact-scroll')).toHaveClass('min-h-0', 'flex-1');
  await act(async () => {});
});
