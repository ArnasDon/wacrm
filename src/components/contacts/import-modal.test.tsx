import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fakeDb, renderEs } from './testing';

const mocks = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => mocks.client }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ accountId: 'account', canEditSettings: true }) }));

const { ImportModal } = await import('./import-modal');
const csv = (lines: string[]) => new File([lines.join('\n')], 'clientes.csv', { type: 'text/csv' });

const choose = (file: File) =>
  fireEvent.change(screen.getByLabelText('Haz clic para elegir un archivo CSV'), { target: { files: [file] } });

let db: ReturnType<typeof fakeDb>;
beforeEach(() => {
  db = fakeDb((call) => {
    if (call.op === 'insert') return { data: (call.payload as unknown[]).map((_row, i) => ({ id: `c${i}` })) };
    if (call.columns === 'phone_normalized') return { data: [{ phone_normalized: '51987654329' }] };
  });
  mocks.client = db.client;
});

it('el total de filas coincide con importadas, omitidas y con error, cada una con su motivo (UX-002)', async () => {
  renderEs(<ImportModal open onOpenChange={() => {}} onImported={() => {}} />);
  choose(csv([
    'teléfono;nombre;correo',
    '+51987654321;Ana;ana@ejemplo.com',
    ';Sin número;',
    'abc;Letras;',
    '+51 987 654 321;Ana otra vez;',
    '+51987654329;Ya está;',
    '+51987654322;Luis;no-es-correo',
  ]));
  fireEvent.click(await screen.findByRole('button', { name: 'Importar 4 contactos' }));

  const summary = await screen.findByRole('status');
  expect(summary).toHaveTextContent('6 filas · importadas: 2 · omitidas: 2 · con error: 2');
  expect(within(summary).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'Fila 3 Sin teléfono: no se importa.',
    'Fila 4 «abc» no es un teléfono válido: no se importa.',
    'Fila 5 +51 987 654 321 se repite en el archivo: omitida.',
    'Fila 6 Ya existe un contacto con +51987654329: omitida.',
    'Fila 7 «no-es-correo» no es un correo válido: se importa sin correo.',
  ]);
  const inserted = db.calls.filter((call) => call.table === 'contacts' && call.op === 'insert').flatMap((call) => call.payload);
  expect(inserted).toMatchObject([
    { phone: '+51987654321', name: 'Ana', email: 'ana@ejemplo.com' },
    { phone: '+51987654322', name: 'Luis', email: null },
  ]);
});

it('dice qué encabezado falta junto al archivo', async () => {
  renderEs(<ImportModal open onOpenChange={() => {}} onImported={() => {}} />);
  choose(csv(['nombre', 'Ana']));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('La primera fila debe incluir el encabezado «teléfono»'));
  expect(screen.getByRole('button', { name: 'Importar 0 contactos' })).toBeDisabled();
});

it('pregunta solo por los números del archivo, sin depender de cuántos contactos haya (BE-003)', async () => {
  renderEs(<ImportModal open onOpenChange={() => {}} onImported={() => {}} />);
  const phones = Array.from({ length: 150 }, (_, i) => `+51987650${String(i).padStart(3, '0')}`);
  choose(csv(['teléfono', ...phones, '+51987654329']));
  fireEvent.click(await screen.findByRole('button', { name: 'Importar 151 contactos' }));
  expect(await screen.findByRole('status')).toHaveTextContent('151 filas · importadas: 150 · omitidas: 1');
  const asked = db.calls.filter((call) => call.columns === 'phone_normalized')
    .map((call) => call.filters.find(([method]) => method === 'in')![2] as string[]);
  expect(asked.map((keys) => keys.length)).toEqual([100, 51]);
  expect(asked.flat()).toContain('51987654329');
});
