import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Contact } from '@/types';
import { fakeDb, renderEs, type DbCall } from './testing';

const mocks = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => mocks.client }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ accountId: 'account', defaultCurrency: 'PEN' }) }));
vi.mock('@/hooks/use-workspace-permissions', () => ({ useWorkspacePermissions: () => ({ can: () => true }) }));
vi.mock('@/hooks/use-ai-summary-note', () => ({ useAiSummaryNote: () => ({ note: null, loading: false }) }));

const { ContactForm } = await import('./contact-form');
const { ContactDetailView } = await import('./contact-detail-view');

const contact = (over: Partial<Contact> = {}) =>
  ({ id: 'c1', name: 'Ana', phone: '+51987654321', email: null, company: 'Acme', source: 'manual', ...over }) as unknown as Contact;
let stored: Contact;
let failing: string[] = [];
let db: ReturnType<typeof fakeDb>;
beforeEach(() => {
  stored = contact();
  failing = [];
  db = fakeDb((call: DbCall) => {
    if (failing.includes(call.table) && call.op === 'select') return { data: null, error: { message: 'down' } };
    if (call.table === 'contacts' && call.op === 'insert') return { data: { id: 'new' } };
    if (call.table === 'contacts' && call.filters.some(([method]) => method === 'single')) return { data: stored };
    if (call.table === 'conversations') return { data: [{ id: 'chat', contact_id: 'c1' }] };
  });
  mocks.client = db.client;
});
const writes = () => db.calls.filter((call) => call.table === 'contacts' && (call.op === 'insert' || call.op === 'update'));

describe('alta de contacto (UX-011, A11Y-008)', () => {
  const open = async (props: Partial<Parameters<typeof ContactForm>[0]> = {}) => {
    renderEs(<ContactForm open onOpenChange={() => {}} onSaved={() => {}} {...props} />);
    // El diálogo pone el foco al abrirse.
    await waitFor(() => expect(screen.getByLabelText('Nombre')).toHaveFocus());
  };
  const phone = () => screen.getByLabelText(/Número de teléfono/);

  it.each([
    ['', 'El número de teléfono es obligatorio'],
    ['Prueba UX', 'Escribe un número con código de país'],
    ['1234567', 'Escribe un número con código de país'],
  ])('con «%s» lo dice en el campo, le da el foco y no guarda', async (value, message) => {
    await open();
    fireEvent.change(phone(), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Crear' }));
    expect(phone()).toHaveAccessibleDescription(expect.stringContaining(message));
    expect(phone()).toBeInvalid();
    expect(phone()).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(writes()).toEqual([]);
  });

  it('acepta espacios y prefijo', async () => {
    await open();
    fireEvent.change(phone(), { target: { value: ' +51 987 654 321 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Crear' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].payload).toMatchObject({ phone: '+51 987 654 321' });
  });

  it('señala un correo que no es válido', async () => {
    await open();
    fireEvent.change(phone(), { target: { value: '+51987654321' } });
    fireEvent.change(screen.getByLabelText('Correo'), { target: { value: 'no-es-correo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Crear' }));
    expect(await screen.findByText(/Escribe un correo válido/)).toBeVisible();
    expect(screen.getByLabelText('Correo')).toHaveFocus();
    expect(writes()).toEqual([]);
  });

  it('un contacto sin teléfono se edita sin pedirlo ni tocarlo', async () => {
    await open({ contact: contact({ phone: '' }) });
    expect(phone()).not.toBeRequired();
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Ana Ríos' } });
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].payload).toMatchObject({ name: 'Ana Ríos' });
    expect(writes()[0].payload).not.toHaveProperty('phone');
    expect(writes()[0].filters).toEqual([['eq', 'id', 'c1']]);
  });
});

describe('ficha de contacto', () => {
  const open = () => renderEs(<ContactDetailView open onOpenChange={() => {}} contactId="c1" onUpdated={() => {}} />);

  it('hay un «Nombre» con el nombre y un solo «Empresa» (UI-003)', async () => {
    open();
    expect(await screen.findByLabelText('Nombre')).toHaveValue('Ana');
    expect(screen.getAllByLabelText('Empresa')).toHaveLength(1);
    expect(screen.getByLabelText('Empresa')).toHaveValue('Acme');
  });

  it('no deja quitar el teléfono, y lo dice en el campo', async () => {
    open();
    fireEvent.change(await screen.findByLabelText(/Teléfono/), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('El número de teléfono es obligatorio');
    expect(screen.getByLabelText(/Teléfono/)).toHaveFocus();
    expect(writes()).toEqual([]);
  });

  it('sin teléfono muestra «Sin teléfono» y se guarda lo demás', async () => {
    stored = contact({ phone: '' });
    open();
    expect(await screen.findByText('Sin teléfono')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Ana Ríos' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].payload).not.toHaveProperty('phone');
  });

  it('lleva a su conversación (PROD-005)', async () => {
    open();
    expect(await screen.findByRole('link', { name: 'Abrir conversación' })).toHaveAttribute('href', '/inbox/chat');
  });

  it('si los campos personalizados no cargan, ofrece reintentar y no guardar', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    failing = ['contact_custom_values'];
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Campos' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar esta información.');
    expect(screen.queryByRole('button', { name: 'Guardar campos personalizados' })).toBeNull();
  });
});
