// El panel de contacto del chat vive en `inbox/`; sus pruebas de datos
// cruzados están allí. Estas cubren nombres, errores y negocios.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Contact } from '@/types';
import { fakeDb, renderEs } from './testing';

const mocks = vi.hoisted(() => ({ client: null as unknown, permissions: new Set<string>() }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => mocks.client }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ accountId: 'account', isViewer: false, defaultCurrency: 'PEN', workspacePermissions: mocks.permissions }),
}));
vi.mock('@/hooks/use-ai-summary-note', () => ({ useAiSummaryNote: () => ({ note: null, loading: false }) }));
vi.mock('@/components/ui/scroll-area', () => ({
  ScrollArea: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/calls/transcription-consent', () => ({ TranscriptionConsent: () => null }));

const { ContactSidebar } = await import('@/components/inbox/contact-sidebar');
// Se descarga al abrirlo: aquí, antes.
await import('@/components/pipelines/chat-deal-form');

let down: string[] = [];
let db: ReturnType<typeof fakeDb>;
beforeEach(() => {
  down = [];
  mocks.permissions = new Set(['pipeline.write']);
  db = fakeDb((call) => {
    if (down.includes(call.table)) return { data: null, error: { message: 'down' } };
    if (call.op === 'insert') return { data: { id: 'new' } };
    if (call.table === 'deals') return { data: [{ id: 'd1', title: 'Pedido anterior', value: 137.5, currency: 'USD', status: 'won' }] };
    if (call.table === 'contact_tasks') return { data: [{ id: 't1', title: 'Llamar', due_at: '2026-12-16T12:00:00Z', completed_at: null }] };
    if (call.table === 'pipelines') return { data: [{ id: 'p1', name: 'Ventas' }, { id: 'p2', name: 'Posventa' }] };
    if (call.table === 'pipeline_stages') {
      return { data: ['p1', 'p2'].flatMap((pipeline_id) => [0, 1].map((position) => ({ id: `${pipeline_id}-${position}`, pipeline_id, position, name: `Etapa ${position}` }))) };
    }
  });
  mocks.client = db.client;
});
const onDealSaved = vi.fn();
const open = (over: Partial<Contact> = {}) =>
  renderEs(<ContactSidebar contact={{ id: 'ana', name: 'Ana', phone: '+51987654321', ...over } as Contact} conversationId="chat" onDealSaved={onDealSaved} />);

it('todos los botones y campos del panel tienen nombre (A11Y-009)', async () => {
  open();
  await screen.findByText('Llamar');
  for (const control of [...screen.getAllByRole('button'), ...screen.getAllByRole('textbox'), screen.getByRole('checkbox')]) {
    expect(control).toHaveAccessibleName();
  }
  expect(screen.getByLabelText('Fecha y hora límite')).toHaveAttribute('type', 'datetime-local');
});

it('sin teléfono ni nombre dice «Sin teléfono»', () => {
  open({ name: undefined, phone: '' });
  expect(screen.getAllByText('Sin teléfono')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: /Copiar/ })).toBeNull();
});

it('si no cargan los datos no dice «Sin negocios» y ofrece reintentar (UI-002)', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  down = ['deals'];
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar los datos del contacto.');
  expect(screen.queryByText('Sin negocios')).toBeNull();
  down = [];
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByText('Pedido anterior')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('crea un negocio para este contacto sin salir del chat (PROD-005)', async () => {
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Crear negocio' }));
  const form = within(await screen.findByRole('dialog', { name: 'Nuevo negocio' }));
  expect(await form.findByLabelText('Contacto')).toHaveDisplayValue('Ana');
  fireEvent.change(form.getByLabelText('Título'), { target: { value: 'Zapatillas' } });
  // Cambiar de embudo cambia las etapas y conserva lo escrito.
  fireEvent.change(form.getByLabelText('Embudo'), { target: { value: 'p2' } });
  expect(form.getByLabelText('Título')).toHaveValue('Zapatillas');
  fireEvent.click(form.getByRole('button', { name: 'Crear negocio' }));
  await waitFor(() => expect(db.calls.filter((call) => call.op === 'insert')).toHaveLength(1));
  expect(db.calls.find((call) => call.op === 'insert')!.payload).toMatchObject({
    title: 'Zapatillas', contact_id: 'ana', pipeline_id: 'p2', stage_id: 'p2-0', status: 'open',
  });
  // Quien muestra el panel se entera: el chat también enseña la etapa.
  await waitFor(() => expect(onDealSaved).toHaveBeenCalledOnce());
});

it('sin permiso de embudos los negocios solo se leen', async () => {
  mocks.permissions = new Set();
  open();
  expect(await screen.findByText('Pedido anterior')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Crear negocio|Pedido anterior/ })).toBeNull();
});
