import { act, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDb, renderEs, type DbCall } from '@/components/contacts/testing';

// La pantalla entera en jsdom tarda más de 1 s con la máquina ocupada.
configure({ asyncUtilTimeout: 10_000 });

const mocks = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => mocks.client }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ accountId: 'account', defaultCurrency: 'PEN' }) }));
vi.mock('@/hooks/use-can', () => ({ useCan: () => true }));
vi.mock('@/hooks/use-workspace-permissions', () => ({ useWorkspacePermissions: () => ({ can: () => true }) }));
vi.mock('@/hooks/use-ai-summary-note', () => ({ useAiSummaryNote: () => ({ note: null, loading: false }) }));
vi.mock('@/components/auth/require-workspace-permission', () => ({
  RequireWorkspacePermission: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('./mobile-contact-list', () => ({ MobileContactList: () => null }));

const { default: ContactsPage } = await import('./page');

const ANA = { id: 'ana', name: 'Ana Ríos', phone: '+51987654321', created_at: '2026-12-16T15:00:00Z' };
const HIDDEN = { id: 'oculto', name: 'WhatsApp', phone: '', created_at: '2026-12-15T15:00:00Z' };
let db: ReturnType<typeof fakeDb>;
let down = false;

const answer = (call: DbCall) => {
  if (down) return { data: null, error: { message: 'down' }, count: null };
  if (call.table === 'contacts') {
    return call.filters.some(([method]) => method === 'single') ? { data: ANA } : { data: [ANA, HIDDEN], count: 2 };
  }
  if (call.table === 'tags') return { data: [{ id: 'vip', name: 'VIP', color: '#111111' }] };
  if (call.table === 'contact_tags' && call.columns === 'contact_id, tag_id') return { data: [{ contact_id: 'ana', tag_id: 'vip' }] };
  if (call.table === 'conversations') return { data: [], count: 1 };
  if (call.table === 'messages') return { data: null, count: 3 };
};
const lists = () => db.calls.filter((call) => call.table === 'contacts' && call.op === 'select' && call.filters.some(([method]) => method === 'range'));

beforeEach(() => {
  down = false;
  db = fakeDb(answer);
  mocks.client = db.client;
});

describe('cargar y buscar (PERF-007)', () => {
  it('al entrar pide la lista una vez y muestra las etiquetas cuando llegan', async () => {
    renderEs(<ContactsPage />);
    expect(await screen.findByText('VIP')).toBeVisible();
    expect(lists()).toHaveLength(1);
  });

  it('escribir de corrido busca una vez, con lo último escrito, y cancela lo anterior', async () => {
    renderEs(<ContactsPage />);
    await screen.findByText('Ana Ríos');
    vi.useFakeTimers();
    try {
      const box = screen.getByPlaceholderText('Buscar por nombre, teléfono o correo...');
      for (const value of ['a', 'an', 'ana', 'ana,']) {
        fireEvent.change(box, { target: { value } });
        await act(() => vi.advanceTimersByTimeAsync(120));
      }
      await act(() => vi.advanceTimersByTimeAsync(400));
      expect(lists()).toHaveLength(2);
      expect(lists()[1].filters.find(([method]) => method === 'or')?.[1]).toContain('name.ilike."%ana,%"');
      expect(lists()[0].signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('errores de carga (UI-002)', () => {
  it('no dice que la agenda está vacía y reintentar la trae', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    down = true;
    renderEs(<ContactsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar los contactos.');
    expect(screen.queryByText('Aún no hay contactos.')).toBeNull();
    down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Ana Ríos')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('tabla', () => {
  it('el nombre es un botón que abre la ficha (A11Y-001)', async () => {
    renderEs(<ContactsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ana Ríos' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Detalles del contacto');
  });

  it('cada menú dice de quién es y quien no tiene número lo indica', async () => {
    renderEs(<ContactsPage />);
    expect(await screen.findByRole('button', { name: 'Acciones de Ana Ríos' })).toBeVisible();
    expect(within(screen.getByRole('row', { name: /WhatsApp/ })).getByText('Sin teléfono')).toBeVisible();
  });
});

describe('eliminar (UX-009)', () => {
  const remove = () => screen.getByRole('button', { name: 'Eliminar' });
  const deleted = () => db.calls.filter((call) => call.op === 'delete');

  it('avisa del chat y de sus mensajes antes de borrar', async () => {
    renderEs(<ContactsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Acciones de Ana Ríos' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Eliminar' }));
    expect(await screen.findByText('También se borrará 1 conversación con 3 mensajes.')).toBeVisible();
    fireEvent.click(remove());
    await waitFor(() => expect(deleted()).toHaveLength(1));
    expect(deleted()[0].filters).toEqual([['in', 'id', ['ana']]]);
  });

  it('en bloque exige escribir la cantidad', async () => {
    renderEs(<ContactsPage />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Seleccionar todos los contactos de esta página' }));
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar seleccionados' }));
    await screen.findByText('También se borrará 1 conversación con 3 mensajes.');
    expect(remove()).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Escribe 2 para confirmar'), { target: { value: '2' } });
    fireEvent.click(remove());
    await waitFor(() => expect(deleted()).toHaveLength(1));
    expect(deleted()[0].filters).toEqual([['in', 'id', ['ana', 'oculto']]]);
  });
});
