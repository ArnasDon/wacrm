import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deal, PipelineStage } from '@/types';
import { fakeDb, renderEs } from '@/components/contacts/testing';

const mocks = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => mocks.client }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ accountId: 'account', defaultCurrency: 'PEN' }) }));

const { DealForm } = await import('./deal-form');

const stages = ['Nuevo', 'Ganado'].map((name, position) =>
  ({ id: `s${position}`, pipeline_id: 'p', name, position, color: '#111111' })) as PipelineStage[];
const deal = (over: Partial<Deal> = {}) => ({
  id: 'd1', title: 'Pedido', value: 0, currency: 'PEN', contact_id: 'ana', stage_id: 's0', pipeline_id: 'p',
  status: 'open', contact: { id: 'ana', name: 'Ana', phone: '+51987654321' }, ...over,
}) as unknown as Deal;

let db: ReturnType<typeof fakeDb>;
beforeEach(() => {
  db = fakeDb((call) => {
    if (call.table === 'deals' && call.op !== 'select') return { data: { id: 'd1' } };
    if (call.table === 'conversations') return { data: { id: 'chat' } };
    if (call.table === 'contacts') return { data: [{ id: 'luis', name: '', phone: '' }] };
  });
  mocks.client = db.client;
});
const writes = () => db.calls.filter((call) => call.table === 'deals' && call.op !== 'select');
const open = (props: Partial<Parameters<typeof DealForm>[0]> = {}) => renderEs(
  <DealForm open onOpenChange={() => {}} pipelineId="p" stages={stages} onSaved={() => {}} deal={deal()} {...props} />,
);

describe('negocio', () => {
  it('«Marcar como ganado» guarda también lo escrito (UX-006)', async () => {
    open();
    fireEvent.change(screen.getByLabelText('Valor'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como ganado' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].payload).toMatchObject({ value: 500, status: 'won', closed_at: expect.any(String) });
  });

  it('guardar sin más no toca el resultado ni la fecha de cierre', async () => {
    open({ deal: deal({ status: 'won' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].payload).not.toHaveProperty('status');
    expect(writes()[0].payload).not.toHaveProperty('closed_at');
  });

  it('al pasar a la última etapa pregunta si se ganó (UX-006)', async () => {
    open();
    fireEvent.change(screen.getByLabelText('Etapa'), { target: { value: 's1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('¿Marcar como ganado?')).toBeVisible();
    expect(writes()).toHaveLength(1);
  });

  it('cada campo tiene su etiqueta y dice qué le falta (A11Y-004, A11Y-008)', () => {
    open({ deal: null });
    for (const name of ['Título', 'Contacto', 'Valor', 'Moneda', 'Fecha estimada de cierre', 'Etapa', 'Asignado a', 'Notas']) {
      expect(screen.getByLabelText(name)).toBeVisible();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Crear negocio' }));
    expect(screen.getByLabelText('Título')).toBeInvalid();
    expect(screen.getByLabelText('Título')).toHaveAccessibleDescription('Escribe un título');
    expect(screen.getByLabelText('Contacto')).toHaveAccessibleDescription('Elige un contacto');
    expect(writes()).toEqual([]);
  });

  it('un negocio cuyo contacto se eliminó se puede cerrar', async () => {
    open({ deal: deal({ contact_id: null as unknown as string, contact: undefined }) });
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como perdido' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].payload).toMatchObject({ contact_id: null, status: 'lost' });
  });

  it('enlaza con su conversación y muestra su contacto aunque la lista no lo traiga (PROD-005)', async () => {
    open();
    expect(await screen.findByRole('link', { name: 'Abrir conversación' })).toHaveAttribute('href', '/inbox/chat');
    await screen.findByRole('option', { name: 'Sin teléfono' });
    expect(screen.getByLabelText('Contacto')).toHaveDisplayValue('Ana');
  });

  it('el contacto se busca en el servidor, y el elegido sigue aunque la búsqueda cambie (BE-003)', async () => {
    mocks.client = (db = fakeDb((call) => {
      if (call.table !== 'contacts') return undefined;
      const [, filter] = call.filters.find(([method]) => method === 'or') ?? [];
      return { data: String(filter).includes('zoe') ? [{ id: 'zoe', name: 'Zoe', phone: '' }] : [{ id: 'luis', name: 'Luis', phone: '' }] };
    })).client;
    open({ deal: null });
    await screen.findByRole('option', { name: 'Luis' });
    fireEvent.change(screen.getByLabelText('Buscar contacto'), { target: { value: 'zoe' } });
    await screen.findByRole('option', { name: 'Zoe' });
    expect(screen.queryByRole('option', { name: 'Luis' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Contacto'), { target: { value: 'zoe' } });
    fireEvent.change(screen.getByLabelText('Buscar contacto'), { target: { value: '' } });
    await screen.findByRole('option', { name: 'Luis' });
    expect(screen.getByLabelText('Contacto')).toHaveDisplayValue('Zoe');
    expect(db.calls.filter((call) => call.table === 'contacts').every((call) => call.filters.some(([method]) => method === 'limit'))).toBe(true);
  });

  it('un guardado que la base no aplica no se da por bueno', async () => {
    const onOpenChange = vi.fn();
    mocks.client = fakeDb((call) => (call.table === 'deals' && call.op === 'update' ? { data: null } : undefined)).client;
    open({ onOpenChange });
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como ganado' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Marcar como ganado' })).toBeEnabled());
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
