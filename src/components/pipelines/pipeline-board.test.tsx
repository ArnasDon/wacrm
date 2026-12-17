import { fireEvent, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Deal, PipelineStage } from '@/types';
import { renderEs } from '@/components/contacts/testing';

vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ defaultCurrency: 'PEN' }) }));
const { PipelineBoard } = await import('./pipeline-board');
const { isFinalStage } = await import('./stages');

const stages = [{ id: 's2', name: 'Ganado', position: 2 }, { id: 's0', name: 'Nuevo', position: 0 }] as PipelineStage[];
const deal = {
  id: 'd1', title: 'Zapatillas', value: 10, currency: 'PEN', stage_id: 's0', status: 'open', expected_close_date: '2026-12-01',
} as unknown as Deal;

// El arrastre con teclado, ratón y dedo necesita medidas reales: se probó en
// navegador (ver informe). Aquí, que cada tarjeta tenga controles separados.
it('una tarjeta se abre con su título y se mueve con su asa, sin controles anidados (A11Y-002)', () => {
  const onEditDeal = vi.fn();
  renderEs(<PipelineBoard stages={stages} deals={[deal]} groups={[]} onLoadMore={() => {}} onDealMoved={() => {}} onAddDeal={() => {}} onEditDeal={onEditDeal} />);
  const card = screen.getByRole('article');
  const [open, handle, ...rest] = within(card).getAllByRole('button');
  expect(rest).toEqual([]);
  expect(open).toHaveAccessibleName('Zapatillas');
  expect(handle).toHaveAccessibleName('Mover Zapatillas');
  expect(open.contains(handle)).toBe(false);
  expect(card.closest('[role=button]')).toBeNull();

  expect(fireEvent.keyDown(open, { key: 'Enter', code: 'Enter' })).toBe(true);
  fireEvent.click(open);
  expect(onEditDeal).toHaveBeenCalledWith(deal);
  // La fecha de cierre es un día: ninguna zona horaria la cambia.
  expect(card).toHaveTextContent('1 dic 2026');
});

it('cada columna cuenta y suma todos sus negocios, no solo las tarjetas cargadas (PERF-005)', () => {
  const onLoadMore = vi.fn();
  const group = { stage_id: 's0', assigned_to: null, status: 'open', closed_this_month: 0 };
  renderEs(
    <PipelineBoard
      stages={stages} deals={[deal]} onLoadMore={onLoadMore} onDealMoved={() => {}} onAddDeal={() => {}} onEditDeal={() => {}}
      groups={[{ ...group, currency: 'PEN', deals: 1200, value: 5000 }, { ...group, currency: 'USD', deals: 3, value: 90 }]}
    />,
  );
  const column = screen.getByRole('heading', { name: 'Nuevo' }).closest('.rounded-xl')!;
  expect(column).toHaveTextContent(/1203/);
  expect(column).toHaveTextContent(/PEN\s?5,000 · \$90/);
  fireEvent.click(screen.getByRole('button', { name: 'Ver más (1 de 1203)' }));
  expect(onLoadMore).toHaveBeenCalledWith('s0');
});

it('la última etapa es la de mayor posición, si hay más de una', () => {
  expect(isFinalStage('s2', stages)).toBe(true);
  expect(isFinalStage('s0', stages)).toBe(false);
  expect(isFinalStage('s2', [stages[0]])).toBe(false);
});
