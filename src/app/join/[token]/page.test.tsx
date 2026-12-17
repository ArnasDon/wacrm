import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';

import messages from '../../../../messages/es.json';
import JoinPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ token: 'token-que-no-existe' }) }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));

afterEach(() => vi.unstubAllGlobals());

const open = async (reason: string) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: false, reason })));
  render(
    <NextIntlClientProvider locale="es" messages={messages}>
      <JoinPage />
    </NextIntlClientProvider>,
  );
  await screen.findByRole('heading', { level: 1 });
};

// UI-010: la plataforma es solo por invitación; un enlace roto no debe
// mandar a un alta que termina en «Solo por invitación».
it.each(['not_found', 'used', 'expired', 'server_error'])('%s: iniciar sesión es la salida y no hay enlace a /signup', async (reason) => {
  await open(reason);
  expect(screen.getByRole('link', { name: messages.JoinPage.signIn }).getAttribute('href')).toBe('/login');
  expect(document.querySelector('a[href^="/signup"]')).toBeNull();
});
