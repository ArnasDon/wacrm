import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admin, createChat, createCompany, dropCompany, must, ROLES, type Company } from '@/test/db/harness';
import { pipelineStats, type DealGroup } from './summary';

let company: Company;
let other: Company;
let pipelineId: string;
let stages: { id: string; name: string; position: number }[];
beforeAll(async () => {
  company = await createCompany('embudo');
  other = await createCompany('embudo-otra');
  const { contactId } = await createChat(company);
  const base = { account_id: company.accountId, user_id: company.ownerId };
  const pipeline = await must(admin.from('pipelines').insert({ ...base, name: 'Ventas' }).select('id').single());
  pipelineId = pipeline.id;
  stages = await must(admin.from('pipeline_stages').insert(
    ['Nuevo', 'Propuesta', 'Cierre'].map((name, position) => ({ pipeline_id: pipelineId, name, position })),
  ).select('id, name, position').order('position'));
  const seller = await must(admin.from('profiles').select('id').eq('user_id', company.members.agent.userId).single());
  const deals = Array.from({ length: 1001 }, (_, i) => ({
    ...base, pipeline_id: pipelineId, stage_id: stages[i % 2].id, contact_id: contactId, title: `Venta ${i}`, value: 10,
    currency: 'PEN', status: 'open', assigned_to: i % 10 === 0 ? seller.id : null, created_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
  }));
  deals.push({ ...deals[0], stage_id: stages[2].id, value: 500, currency: 'COP' });
  for (let i = 0; i < deals.length; i += 500) await must(admin.from('deals').insert(deals.slice(i, i + 500)).select('id'));
}, 120_000);
afterAll(async () => {
  await dropCompany(company);
  await dropCompany(other);
});

const summary = async (db = company.members.agent.client) =>
  must(db.rpc('pipeline_summary', { p_pipeline_id: pipelineId })) as Promise<DealGroup[]>;

describe('un embudo con más de 1.000 negocios (PERF-005)', () => {
  it.each(ROLES)('el rol %s ve las cifras de todos', async (role) => {
    const stats = pipelineStats(await summary(company.members[role].client), stages as never, 'PEN');
    expect(stats.totalCount).toBe(1002);
    expect(stats.totals).toEqual([{ currency: 'PEN', value: 10_010 }, { currency: 'COP', value: 500 }]);
  });

  it('el tablero abre con las 50 más recientes de cada etapa, con su contacto y su vendedor', async () => {
    const db = company.members.agent.client;
    const read = (args: object) => must(db.rpc('pipeline_board', { p_pipeline_id: pipelineId, ...args })
      .select('id, title, stage_id, contact:contacts(name), assignee:profiles!deals_assigned_to_fkey(id)')) as Promise<Record<string, unknown>[]>;
    const board = await read({});
    expect(stages.map(({ id }) => board.filter((deal) => deal.stage_id === id).length)).toEqual([50, 50, 1]);
    expect(board.map((deal) => deal.title)).toContain('Venta 1000');
    expect(board.map((deal) => deal.title)).not.toContain('Venta 1');
    expect(board[0].contact).toEqual({ name: 'Cliente sintético' });
    const { assigned_to } = (await summary()).find((group) => group.assigned_to)!;
    const mine = await read({ p_assigned_to: assigned_to, p_per_stage: 10 });
    expect(mine.length).toBe(11);
    expect(mine.every((deal) => (deal.assignee as { id: string }).id === assigned_to)).toBe(true);
  });

  it('para otra empresa no existe', async () => {
    const db = other.members.owner.client;
    expect(await summary(db)).toEqual([]);
    expect(await must(db.rpc('pipeline_board', { p_pipeline_id: pipelineId }).select('id'))).toEqual([]);
  });
});
