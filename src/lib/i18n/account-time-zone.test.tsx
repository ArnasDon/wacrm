import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider, useFormatter } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import { CLOCK } from './date-locale';
import { dayKey, setTimeZone } from './time-zone';

const db = vi.hoisted(() => ({ timezone: 'Europe/Madrid' as string | undefined }));
vi.mock('@/lib/diagnostics/auth-trace', () => ({ recordAuthTrace: vi.fn(), installAuthTraceHandle: vi.fn() }));
vi.mock('@/lib/supabase/client', () => {
  const session = { user: { id: 'ana' } };
  const row = (table: string) => table === 'profiles'
    ? { id: 'p', full_name: 'Ana', email: 'a@b.c', account_id: 'acct', account_role: 'owner' }
    : { id: 'acct', name: 'Acme', default_currency: 'PEN', timezone: db.timezone };
  return {
    createClient: () => ({
      auth: {
        getSession: async () => ({ data: { session }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
      from: (table: string) => {
        const answer = { data: row(table), error: null };
        const query = {
          select: () => query,
          eq: () => query,
          limit: async () => ({ data: [row(table)], error: null }),
          maybeSingle: async () => answer,
        };
        return query;
      },
    }),
  };
});
const { AuthProvider, useAuth } = await import('@/hooks/use-auth');

const at = new Date('2026-12-16T01:30:00Z');
function Screen() {
  const { refreshProfile } = useAuth();
  return (
    <button onClick={() => void refreshProfile()}>
      {useFormatter().dateTime(at, CLOCK)} {dayKey(at)}
    </button>
  );
}

afterEach(() => setTimeZone(null));

it('las fechas salen con la hora de la empresa, y cambian al cambiar la zona (D-3)', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ accountId: 'acct', permissions: [] })));
  render(
    <NextIntlClientProvider locale="es" messages={{}} timeZone="America/Lima">
      <AuthProvider><Screen /></AuthProvider>
    </NextIntlClientProvider>
  );
  await waitFor(() => expect(screen.getByRole('button')).toHaveTextContent('02:30 2026-12-16'));
  db.timezone = 'America/Bogota';
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(screen.getByRole('button')).toHaveTextContent('20:30 2026-12-15'));
});
