import { describe, expect, it } from 'vitest';

import { extractStore, matchErpStore, upsertStoreFromErp } from './store-sync';
import { processErpEvent, type ErpProcessContext } from './process';

const STORES = [
  { id: 's1', name: 'Shastri Nagar', code: 'SHNR' },
  { id: 's2', name: 'bardoli', code: 'BARD' },
];

describe('extractStore', () => {
  it('reads a store and cleans it', () => {
    expect(extractStore({ store: { name: ' New Shop ', code: 'nshp', phone: '0000000000', reviewUrl: 'not a link' } })).toEqual({
      erpStoreId: undefined, name: 'New Shop', code: 'NSHP', phone: null, reviewUrl: null, active: true, previousName: null,
    });
  });
  it('refuses a store with no name or code', () => {
    expect(extractStore({ store: { name: 'X' } })).toBeNull();
    expect(extractStore({ store: { code: 'AB' } })).toBeNull();
    expect(extractStore({})).toBeNull();
  });
});

describe('matchErpStore', () => {
  const s = (o: Partial<ReturnType<typeof extractStore>>) => ({ name: 'x', code: 'ZZZ', phone: null, reviewUrl: null, active: true, previousName: null, ...o });
  it('matches by short code first', () => {
    expect(matchErpStore(STORES, s({ name: 'Bardoli Main', code: 'BARD' }))?.id).toBe('s2');
  });
  it('then by the previous name (a rename)', () => {
    expect(matchErpStore(STORES, s({ name: 'Shastri Nagar Delhi', code: 'SND', previousName: 'Shastri Nagar' }))?.id).toBe('s1');
  });
  it('a new store matches nothing', () => {
    expect(matchErpStore(STORES, s({ name: 'Rohini', code: 'ROHI' }))).toBeNull();
  });
});

/** A fake db: the stores table, recording updates and inserts. */
function ctxWith(rows: Record<string, unknown>[]) {
  const writes: { op: string; fields: Record<string, unknown>; where: Record<string, unknown> }[] = [];
  const db = {
    from: (table: string) => {
      expect(table).toBe('stores');
      return {
        select: () => ({ eq: async () => ({ data: rows, error: null }) }),
        update: (fields: Record<string, unknown>) => {
          const w = { op: 'update', fields, where: {} as Record<string, unknown> };
          writes.push(w);
          const chain = { eq: (c: string, v: unknown) => { w.where[c] = v; return chain; }, then: (ok: (r: unknown) => unknown) => Promise.resolve({ error: null }).then(ok) };
          return chain;
        },
        insert: async (fields: Record<string, unknown>) => { writes.push({ op: 'insert', fields, where: {} }); return { error: null }; },
      };
    },
  };
  const ctx = { db, accountId: 'acc-1', currency: 'INR', reviewUrl: null, reviewDelayDays: 3, allowedBranches: [] } as unknown as ErpProcessContext;
  return { ctx, writes };
}

describe('upsertStoreFromErp', () => {
  it('creates a new store with the ERP\'s details', async () => {
    const { ctx, writes } = ctxWith(STORES);
    const out = await upsertStoreFromErp(ctx, { store: { name: 'Rohini', code: 'ROHI', phone: '+91 90000 00000', reviewUrl: 'https://g.page/r/abc/review' } });
    expect(out.status).toBe('done');
    expect(out.detail).toMatch(/created "Rohini" \(ROHI\)/);
    expect(writes).toEqual([{ op: 'insert', where: {}, fields: { account_id: 'acc-1', name: 'Rohini', code: 'ROHI', phone: '+91 90000 00000', review_url: 'https://g.page/r/abc/review', active: true } }]);
  });
  it('renames and updates the matching store, and closes it when the ERP closed it', async () => {
    const { ctx, writes } = ctxWith(STORES);
    const out = await upsertStoreFromErp(ctx, { store: { name: 'Bardoli Main', code: 'BARD', phone: '+91 90000 00001', active: false } });
    expect(out.detail).toMatch(/renamed "bardoli" → "Bardoli Main" \(BARD\) — closed/);
    expect(writes[0].op).toBe('update');
    expect(writes[0].where).toMatchObject({ id: 's2', account_id: 'acc-1' });
    expect(writes[0].fields).toMatchObject({ name: 'Bardoli Main', active: false });
  });
  it('skips an unusable store', async () => {
    const { ctx, writes } = ctxWith(STORES);
    expect((await upsertStoreFromErp(ctx, { store: { name: '' } })).status).toBe('skipped');
    expect(writes).toHaveLength(0);
  });
  it('is routed by processErpEvent and needs no customer', async () => {
    const { ctx, writes } = ctxWith(STORES);
    const out = await processErpEvent(ctx, { id: '1', type: 'store.upsert', data: { store: { name: 'Rohini', code: 'ROHI' } } });
    expect(out.status).toBe('done');
    expect(writes[0].op).toBe('insert');
  });
});
