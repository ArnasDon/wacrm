import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, expect, it, vi } from 'vitest';
import es from '../../../messages/es.json';

const state = vi.hoisted(() => ({
  permissions: new Set<string>(),
  retained: 2,
  deleted: [] as string[],
  /** Calls this person may not delete. */
  locked: [] as string[],
}));
vi.mock('@/hooks/use-workspace-permissions', () => ({
  useWorkspacePermissions: () => ({ can: (name: string) => state.permissions.has(name) }),
}));
vi.mock('@/lib/supabase/client', () => {
  const rows: Record<string, unknown[]> = {
    conversations: [{ id: 'A' }],
    messages: ['c1', 'c2'].map((call) => ({ message_id: call, conversation_id: 'A' })),
  };
  const from = (table: string) => {
    const query: Record<string, unknown> = {
      then: (done: (value: unknown) => unknown) => Promise.resolve({ data: rows[table], error: null }).then(done),
    };
    for (const name of ['select', 'eq', 'in']) query[name] = () => query;
    return query;
  };
  return { createClient: () => ({ from }) };
});
const { TranscriptionConsent } = await import('./transcription-consent');

beforeEach(() => {
  Object.assign(state, {
    permissions: new Set(['contacts.write', 'transcripts.read_team', 'transcripts.delete']),
    retained: 2, deleted: [], locked: [],
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/calls/consent') return Response.json({ success: true, retained: JSON.parse(String(init!.body)).granted ? 0 : state.retained });
    if (init?.method === 'DELETE') {
      state.deleted.push(new URL(url, 'http://x').searchParams.get('id')!);
      return Response.json({ success: true });
    }
    const call = new URL(url, 'http://x').searchParams.get('call');
    return Response.json(call
      ? { id: `session-${call}`, canDelete: !state.locked.includes(call), transcript: { transcript_text: 'texto' } }
      : { consent: { granted: true, purpose: 'calidad' } });
  }));
  render(
    <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
      <TranscriptionConsent contactId="k" />
    </NextIntlClientProvider>
  );
});
async function revoke(button = 'Registrar retiro') {
  fireEvent.click(screen.getByRole('button', { name: 'Consentimiento de transcripción' }));
  await waitFor(() => expect(screen.getByLabelText(/Finalidad/)).toHaveValue('calidad'));
  fireEvent.change(screen.getByLabelText(/Dónde se otorgó/), { target: { value: 'chat' } });
  fireEvent.change(screen.getByLabelText(/Referencia/), { target: { value: 'mensaje' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: button })));
}

it('withdrawing says what is kept, and deletes it only after confirming (PRIV-004)', async () => {
  await revoke();
  expect(screen.getByText(/Se conservan 2 transcripciones/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Eliminar las 2 transcripciones' }));
  expect(state.deleted).toEqual([]);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Eliminar definitivamente' })));
  await waitFor(() => expect(state.deleted).toEqual(['session-c1', 'session-c2']));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('says what is left when not everything could be deleted', async () => {
  state.locked = ['c2'];
  await revoke();
  fireEvent.click(screen.getByRole('button', { name: 'Eliminar las 2 transcripciones' }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Eliminar definitivamente' })));
  expect(await screen.findByText(/Se conserva 1 transcripción/)).toBeVisible();
});

it('who cannot delete is told whom to ask', async () => {
  state.permissions.delete('transcripts.delete');
  await revoke();
  expect(screen.getByText(/Pide a quien administra/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Eliminar/ })).toBeNull();
});

it('closes at once when nothing is kept', async () => {
  state.retained = 0;
  await revoke();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
