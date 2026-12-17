// PERF-004: perfil, empresa y permisos salen a la vez. Los datos de la
// pantalla esperan a esa única ronda, no a tres seguidas.
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/diagnostics/auth-trace', () => ({
  recordAuthTrace: vi.fn(),
  installAuthTraceHandle: vi.fn(),
}));

interface Request { what: string; answer: (value: unknown) => void }
let requests: Request[] = [];
const ask = (what: string) => new Promise((answer) => { requests.push({ what, answer }); });
let emit: (event: string, session: unknown) => void = () => {};

const session = { user: { id: 'u1' } };
const profile = {
  id: 'p1', full_name: 'Ana', email: 'ana@example.test', avatar_url: null, role: null,
  beta_features: [], account_id: 'acct', account_role: 'agent',
};
const company = { id: 'acct', name: 'Empresa', default_currency: 'PEN' };

/** Accepts any chain of filters and asks once, when it is awaited. */
function query(table: string) {
  const filters: string[] = [];
  const builder: Record<string, unknown> = {
    then: (ok: (value: unknown) => unknown, fail: (reason: unknown) => unknown) =>
      ask([table, ...filters].join(' ')).then(ok, fail),
  };
  for (const method of ['select', 'limit', 'maybeSingle']) builder[method] = () => builder;
  builder.eq = (column: string, value: string) => { filters.push(`${column}=${value}`); return builder; };
  return builder;
}

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      onAuthStateChange: (listener: typeof emit) => {
        emit = listener;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
    from: query,
  }),
}));

const { AuthProvider, useAuth } = await import('@/hooks/use-auth');

function Probe() {
  const { profileLoading, account, workspacePermissions, defaultCurrency } = useAuth();
  return (
    <output>
      {`${profileLoading ? 'cargando' : 'listo'} ${account?.name ?? '-'} ${defaultCurrency} `}
      {workspacePermissions ? [...workspacePermissions].join(',') || 'ninguno' : 'sin permisos'}
    </output>
  );
}

const open = () => render(<AuthProvider><Probe /></AuthProvider>);
const asked = () => requests.map(({ what }) => what);
const answer = (what: string, value: unknown) => act(async () => {
  const index = requests.findIndex((request) => request.what.startsWith(what));
  requests.splice(index, 1)[0].answer(value);
});
const permissions = (accountId: string, list: string[]) =>
  ({ ok: true, json: async () => ({ accountId, permissions: list }) });

beforeEach(() => {
  requests = [];
  vi.stubGlobal('fetch', vi.fn((url: string) => ask(url)));
});
afterEach(() => vi.unstubAllGlobals());

describe('arranque de la sesión', () => {
  it('pide perfil, empresa y permisos sin esperar a ninguno', async () => {
    open();
    await waitFor(() => expect(asked()).toHaveLength(3));
    expect(asked().sort()).toEqual(['/api/account/permissions', 'accounts', 'profiles user_id=u1']);

    await answer('/api', permissions('acct', ['contacts.read']));
    await answer('accounts', { data: [company], error: null });
    await answer('profiles', { data: profile, error: null });
    expect(await screen.findByText('listo Empresa PEN contacts.read')).toBeInTheDocument();
    // Nada más en vuelo: lo siguiente que se pida ya son los datos.
    expect(asked()).toEqual([]);
  });

  it('el aviso inicial de sesión no repite las peticiones', async () => {
    open();
    act(() => emit('INITIAL_SESSION', session));
    await waitFor(() => expect(asked()).toHaveLength(3));
    act(() => emit('TOKEN_REFRESHED', session));
    await act(async () => {});
    expect(asked()).toHaveLength(3);
  });

  it('no acepta permisos de otra empresa', async () => {
    open();
    await waitFor(() => expect(asked()).toHaveLength(3));
    await answer('/api', permissions('otra', ['contacts.read']));
    await answer('accounts', { data: [company], error: null });
    await answer('profiles', { data: profile, error: null });
    expect(await screen.findByText('listo Empresa PEN ninguno')).toBeInTheDocument();
  });

  it('si la lectura rápida no trae la empresa del perfil, la busca por su id', async () => {
    open();
    await waitFor(() => expect(asked()).toHaveLength(3));
    await answer('/api', permissions('acct', ['contacts.read']));
    await answer('accounts', { data: [], error: null });
    await answer('profiles', { data: profile, error: null });
    await waitFor(() => expect(asked()).toEqual(['accounts id=acct']));
    await answer('accounts', { data: company, error: null });
    expect(await screen.findByText('listo Empresa PEN contacts.read')).toBeInTheDocument();
  });
});
