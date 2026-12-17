import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, expect, it, vi } from 'vitest';

import messages from '../../../messages/es.json';
import { WhatsAppConfig } from './whatsapp-config';

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({
    user: { id: 'u' }, accountId: 'a', accountRole: 'owner', isOwner: true, loading: false, profileLoading: false,
  }),
}));
vi.mock('@/lib/supabase/client', () => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null, error: null }) };
  const client = { from: () => query };
  return { createClient: () => client };
});
vi.mock('./meta-app-settings', () => ({ MetaAppSettings: () => null }));

const save = async (status: number, body: unknown) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(body, { status })));
  render(
    <NextIntlClientProvider locale="es" messages={messages}>
      <WhatsAppConfig />
    </NextIntlClientProvider>,
  );
  const token = await screen.findByPlaceholderText(messages.Settings.whatsapp.accessTokenPlaceholder);
  fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: '900100' } });
  fireEvent.focus(token);
  fireEvent.change(token, { target: { value: 'synthetic' } });
  fireEvent.click(screen.getByRole('button', { name: messages.Settings.whatsapp.saveConfig }));
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  return toast.error.mock.calls[0][0] as string;
};

beforeEach(() => vi.clearAllMocks());

it.each([
  [400, { code: 'meta_token', error: 'x' }, /Meta rechazó el token/],
  [400, { code: 'meta_number', error: 'x' }, /no encontró ese número/],
  [500, { code: 'server', detail: '23502', error: 'x' }, /error nuestro \(código 23502\)/],
  [403, { code: 'reauth_required', error: 'texto del servidor que no debe verse' }, /Vuelve a iniciar sesión/],
])('%s %o dice qué revisar', async (status, body, text) => {
  expect(await save(status, body)).toMatch(text);
});

// UX-010: sin código conocido, habla el estado, nunca el texto del servidor.
it('no enseña el texto de la base de datos', async () => {
  const shown = await save(500, { error: 'relation "whatsapp_config" does not exist' });
  expect(shown).not.toMatch(/relation|does not exist/);
  expect(shown).toMatch(/Algo falló de nuestro lado/);
});
