// Lo que cada rol ve de las campañas, y lo que el asistente ofrece.
import { render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import messages from '../../../messages/es.json';
import type { AccountRole } from '@/lib/auth/roles';

const state = vi.hoisted(() => ({
  role: 'admin' as string,
  replace: vi.fn(),
  error: null as { message: string } | null,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: state.replace }),
  useParams: () => ({ id: 'b1' }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ accountId: 'a1', accountRole: state.role as AccountRole, profileLoading: false }),
}));
vi.mock('@/lib/supabase/client', () => {
  const campaign = {
    id: 'b1', name: 'Promo', template_name: 'promo', status: 'sent', created_at: '2026-12-01T00:00:00Z',
    total_recipients: 0, sent_count: 0, delivered_count: 0, read_count: 0, replied_count: 0, failed_count: 0,
  };
  // Cualquier cadena de filtros termina en la misma respuesta.
  const query = (table: string) => {
    let single = false;
    const chain: unknown = new Proxy(() => {}, {
      get: (_target, key) => {
        if (key === 'then') {
          const rows = table === 'broadcasts' ? [campaign] : [];
          const answer = state.error
            ? { data: null, error: state.error }
            : { data: single ? campaign : rows, error: null };
          return (resolve: (value: unknown) => void) => resolve(answer);
        }
        if (key === 'single') single = true;
        return () => chain;
      },
    });
    return chain;
  };
  return { createClient: () => ({ from: query }) };
});

import BroadcastDetailPage from '@/app/(dashboard)/broadcasts/[id]/page';
import NewBroadcastPage from '@/app/(dashboard)/broadcasts/new/page';
import BroadcastsPage from '@/app/(dashboard)/broadcasts/page';
import { ScreenMemoryProvider } from '@/hooks/use-remembered-state';
import { Step2SelectAudience } from './step2-select-audience';

const show = (ui: ReactNode) =>
  render(
    <NextIntlClientProvider locale="es" timeZone="UTC" messages={messages}>
      <ScreenMemoryProvider>{ui}</ScreenMemoryProvider>
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  state.role = 'admin';
  state.error = null;
});

describe.each([
  ['owner', true],
  ['admin', true],
  ['supervisor', false],
  ['agent', false],
  ['viewer', false],
])('como %s', (role, allowed) => {
  beforeEach(() => {
    state.role = role;
  });

  it(`${allowed ? 'puede' : 'no puede'} empezar una campaña`, async () => {
    show(<BroadcastsPage />);
    const button = await screen.findByRole('button', { name: /Nueva difusión/ });
    expect((button as HTMLButtonElement).disabled).toBe(!allowed);
  });

  it(`${allowed ? 'entra' : 'no entra'} en el asistente`, () => {
    show(<NewBroadcastPage />);
    expect(Boolean(screen.queryByRole('heading', { name: 'Nueva difusión' }))).toBe(allowed);
    expect(state.replace).toHaveBeenCalledTimes(allowed ? 0 : 1);
  });

  it(`ve la campaña y ${allowed ? 'puede' : 'no puede'} eliminarla`, async () => {
    show(<BroadcastDetailPage />);
    expect(await screen.findByRole('heading', { name: 'Promo' })).toBeInTheDocument();
    expect(Boolean(screen.queryByRole('button', { name: 'Eliminar' }))).toBe(allowed);
  });
});

describe('paso de audiencia', () => {
  const step = (
    <Step2SelectAudience audience={{ type: 'all' }} onUpdate={() => {}} onNext={() => {}} onBack={() => {}} />
  );

  it('no ofrece subir un CSV', () => {
    show(step);
    expect(screen.getByRole('button', { name: /Todos los contactos/ })).toBeInTheDocument();
    expect(screen.queryByText(/CSV/)).toBeNull();
  });

  it('si no puede contar, lo dice en vez de mostrar un número', async () => {
    state.error = { message: 'simulado' };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    show(step);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No se pudo calcular la audiencia'));
    expect(screen.queryByText(/destinatario/)).toBeNull();
  });
});
