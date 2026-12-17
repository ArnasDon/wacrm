import { describe, expect, it } from 'vitest';
import type { Deal, PipelineStage } from '@/types';
import { computeStageProbability, moveInSummary, pipelineStats, vendorStats, type DealGroup } from './summary';

const stages = [0, 1, 2].map((position) => ({ id: `s${position}`, position })) as PipelineStage[];
const group = (over: Partial<DealGroup>): DealGroup =>
  ({ stage_id: 's0', assigned_to: 'ana', status: 'open', currency: 'PEN', deals: 1, value: 100, closed_this_month: 0, ...over });

it('la probabilidad va del 10 % al 90 %, y la última etapa es el 100 %', () => {
  expect(stages.map((stage) => computeStageProbability(stage, stages))).toEqual([0.1, 0.9, 1]);
});

describe('cifras de un embudo', () => {
  const groups = [
    group({ deals: 2, value: 100 }),
    group({ stage_id: 's1', currency: 'USD', deals: 3, value: 900 }),
    group({ stage_id: 's2', status: 'won', deals: 4, value: 300, closed_this_month: 3 }),
    group({ status: 'lost', deals: 5, value: 5000, closed_this_month: 1, assigned_to: null }),
  ];

  it('un total por moneda: nada se suma entre monedas (COV-010)', () => {
    const stats = pipelineStats(groups, stages, 'PEN');
    expect(stats).toMatchObject({ totalCount: 9, openCount: 5, wonThisMonth: 3, lostThisMonth: 1 });
    expect(stats.totals).toEqual([{ currency: 'PEN', value: 400 }, { currency: 'USD', value: 900 }]);
    expect(stats.averages).toEqual([{ currency: 'PEN', value: 400 / 6 }, { currency: 'USD', value: 300 }]);
    expect(stats.weighted).toEqual([{ currency: 'PEN', value: 10 }, { currency: 'USD', value: 810 }]);
  });

  it('por vendedor, con lo de nadie al final', () => {
    const stats = vendorStats([...groups, group({ assigned_to: 'luis', value: 9999 })], 'PEN');
    expect(stats.map(({ id, dealCount, wonCount, conversionRate }) => [id, dealCount, wonCount, conversionRate])).toEqual([
      ['luis', 1, 0, null], ['ana', 9, 4, 1], [null, 0, 0, 0],
    ]);
  });
});

it('mover una tarjeta lleva su importe de una columna a la otra', () => {
  const deal = { id: 'd', stage_id: 's0', assigned_to: 'ana', status: 'open', currency: 'pen', value: 40 } as Deal;
  const moved = moveInSummary([group({ deals: 2, value: 100 })], deal, 's1');
  expect(moved.map(({ stage_id, deals, value }) => [stage_id, deals, value])).toEqual([['s0', 1, 60], ['s1', 1, 40]]);
});
