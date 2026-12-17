import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fakeDb, renderEs, type DbCall } from '@/components/contacts/testing';

const mocks = vi.hoisted(() => ({ client: null as unknown, toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => mocks.client }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ accountId: 'account', defaultCurrency: 'PEN' }) }));
vi.mock('@/hooks/use-workspace-permissions', () => ({ useWorkspacePermissions: () => ({ can: () => true }) }));
vi.mock('@/hooks/use-ai-summary-note', () => ({ useAiSummaryNote: () => ({ note: null, loading: false }) }));

const { ContactDetailView } = await import('@/components/contacts/contact-detail-view');

/** What the table holds: the fake applies each write unless it has to fail. */
let values: Map<string, string>;
let failing: 'write' | 'delete' | undefined;
beforeEach(() => {
  values = new Map([['talla', 'M'], ['color', 'rojo'], ['ciudad', 'Lima']]);
  failing = undefined;
  mocks.client = fakeDb((call: DbCall) => {
    if (call.table === 'contacts') return { data: { id: 'c1', name: 'Ana', phone: '+51987654321', source: 'manual' } };
    if (call.table === 'custom_fields') return { data: ['talla', 'color', 'ciudad'].map((id) => ({ id, field_name: id })) };
    if (call.table !== 'contact_custom_values') return;
    if (call.op === 'select') return { data: [...values].map(([custom_field_id, value]) => ({ custom_field_id, value })) };
    if (failing && (call.op === 'delete') === (failing === 'delete')) return { data: null, error: { message: 'down' } };
    if (call.op === 'delete') {
      const only = call.filters.find(([method]) => method === 'in')?.[2] as string[] | undefined;
      for (const id of only ?? [...values.keys()]) values.delete(id);
    } else {
      for (const row of call.payload as unknown as { custom_field_id: string; value: string }[]) values.set(row.custom_field_id, row.value);
    }
    return { data: null, error: null };
  }).client;
});

async function save() {
  renderEs(<ContactDetailView open onOpenChange={() => {}} contactId="c1" onUpdated={() => {}} />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Campos' }));
  fireEvent.change(await screen.findByDisplayValue('M'), { target: { value: ' L ' } });
  fireEvent.change(screen.getByDisplayValue('rojo'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar campos personalizados' }));
}

it('guarda lo escrito, quita solo lo vaciado y conserva el resto', async () => {
  await save();
  await waitFor(() => expect(values).toEqual(new Map([['talla', 'L'], ['ciudad', 'Lima']])));
});

it('si no se pudo guardar, lo dice y no se pierde ningún valor', async () => {
  failing = 'write';
  await save();
  await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled());
  expect(values).toEqual(new Map([['talla', 'M'], ['color', 'rojo'], ['ciudad', 'Lima']]));
});

it('si no se pudo quitar un valor, no lo da por guardado', async () => {
  failing = 'delete';
  await save();
  await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled());
  expect(mocks.toast.success).not.toHaveBeenCalled();
});
