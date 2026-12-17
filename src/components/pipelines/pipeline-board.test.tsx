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
  renderEs(<PipelineBoard stages={stages} deals={[deal]} onDealMoved={() => {}} onAddDeal={() => {}} onEditDeal={onEditDeal} />);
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

it('la última etapa es la de mayor posición, si hay más de una', () => {
  expect(isFinalStage('s2', stages)).toBe(true);
  expect(isFinalStage('s0', stages)).toBe(false);
  expect(isFinalStage('s2', [stages[0]])).toBe(false);
});
