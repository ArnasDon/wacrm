import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDb, renderEs } from '@/components/contacts/testing';

const mocks = vi.hoisted(() => ({ client: null as unknown, move: null as null | ((deal: string, stage: string) => void) }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => mocks.client }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ accountId: 'account', defaultCurrency: 'PEN', profile: { id: 'me' } }) }));
vi.mock('@/hooks/use-can', () => ({ useCan: () => true }));
vi.mock('@/hooks/use-workspace-permissions', () => ({ useWorkspacePermissions: () => ({ can: () => true }) }));
vi.mock('@/hooks/use-media-query', () => ({ useMediaQuery: () => false }));
vi.mock('@/components/auth/require-workspace-permission', () => ({
  RequireWorkspacePermission: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@/components/pipelines/pipeline-board', () => ({
  PipelineBoard: ({ deals, onDealMoved, onLoadMore }: {
    deals: { title: string }[]; onDealMoved: (deal: string, stage: string) => void; onLoadMore: (stage: string) => void;
  }) => {
    mocks.move = onDealMoved;
    return (
      <>
        <p>Tablero</p>
        <p data-testid="cards">{deals.map((deal) => deal.title).join(',')}</p>
        <button onClick={() => onLoadMore('s0')}>más</button>
      </>
    );
  },
}));
vi.mock('@/components/pipelines/pipeline-settings', () => ({ PipelineSettings: () => null }));

const { default: PipelinesPage } = await import('./page');

const deal = (id: string, title: string, created_at: string) =>
  ({ id, title, created_at, pipeline_id: 'p', stage_id: 's0', status: 'open', value: 5, currency: 'PEN', assigned_to: null });
let down: string[] = [];
let empty = false;
let db: ReturnType<typeof fakeDb>;
beforeEach(() => {
  down = [];
  empty = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db = fakeDb((call) => {
    if (down.includes(call.table)) return { data: null, error: { message: 'down' } };
    if (call.op === 'insert') return { data: null, error: { message: 'no' } };
    if (call.op === 'update') return { data: { id: 'd1' } };
    if (call.table === 'pipelines') return { data: empty ? [] : [{ id: 'p', name: 'Ventas' }] };
    if (call.table === 'pipeline_stages') {
      return { data: [{ id: 's0', pipeline_id: 'p', name: 'Nuevo', position: 0 }, { id: 's1', pipeline_id: 'p', name: 'Ganado', position: 1 }] };
    }
    if (call.table === 'pipeline_board') return { data: [deal('d1', 'Pedido', '2026-12-10T00:00:00Z')] };
    if (call.table === 'pipeline_summary') {
      return { data: [{ stage_id: 's0', assigned_to: null, status: 'open', currency: 'PEN', deals: 2500, value: 3_126_250, closed_this_month: 0 }] };
    }
    if (call.table === 'deals') return { data: [deal('d1', 'Pedido', '2026-12-10T00:00:00Z'), deal('d2', 'Antiguo', '2026-12-01T00:00:00Z')] };
  });
  mocks.client = db.client;
});
const updates = () => db.calls.filter((call) => call.op === 'update').map((call) => call.payload);

describe('errores de carga (UI-002)', () => {
  it('sin la lista no invita a crear un embudo ni lo crea', async () => {
    down = ['pipelines'];
    renderEs(<PipelinesPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar los embudos.');
    expect(screen.queryByText('Crea un embudo para empezar a hacer seguimiento de negocios')).toBeNull();
    expect(db.calls.some((call) => call.op === 'insert')).toBe(false);
    down = [];
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Tablero')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['las etapas y los negocios', ['pipeline_board', 'pipeline_stages']],
    ['las cifras', ['pipeline_summary']],
  ])('sin %s no muestra métricas en cero', async (_what, tables) => {
    down = tables;
    renderEs(<PipelinesPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar los negocios de este embudo.');
    expect(screen.queryByText('Valor del embudo')).toBeNull();
  });

  it('una empresa sin embudos sí ve la invitación', async () => {
    empty = true;
    renderEs(<PipelinesPage />);
    expect(await screen.findByText('Crea un embudo para empezar a hacer seguimiento de negocios')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

it('las cifras son de todos los negocios, y las tarjetas se piden por páginas (PERF-005)', async () => {
  renderEs(<PipelinesPage />);
  await screen.findByText('Tablero');
  expect(screen.getByText('Total de negocios').closest('.rounded-lg')).toHaveTextContent('2500');
  expect(screen.getByText('Valor del embudo').closest('.rounded-lg')).toHaveTextContent(/PEN\s?3,126,250/);
  expect(screen.getByTestId('cards')).toHaveTextContent('Pedido');
  fireEvent.click(screen.getByRole('button', { name: 'más' }));
  await waitFor(() => expect(screen.getByTestId('cards')).toHaveTextContent('Pedido,Antiguo'));
  const [more] = db.calls.filter((call) => call.table === 'deals');
  expect(more.filters).toContainEqual(['limit', 50]);
  expect(more.filters).toContainEqual(['or', 'created_at.lt.2026-12-10T00:00:00Z,and(created_at.eq.2026-12-10T00:00:00Z,id.lt.d1)']);
});

describe('mover a la última etapa (UX-006)', () => {
  it('pregunta, y solo gana el negocio si se confirma', async () => {
    renderEs(<PipelinesPage />);
    await screen.findByText('Tablero');
    await waitFor(() => expect(screen.getByTestId('cards')).toHaveTextContent('Pedido'));
    mocks.move!('d1', 's1');
    expect(await screen.findByText('¿Marcar como ganado?')).toBeVisible();
    expect(updates()).toEqual([{ stage_id: 's1' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como ganado' }));
    await waitFor(() => expect(updates()).toHaveLength(2));
    expect(updates()[1]).toMatchObject({ status: 'won', closed_at: expect.any(String) });
  });
});
