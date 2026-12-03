// ============================================================
// `store.upsert` — the ERP keeps its stores in step with the CRM.
//
// A new store used to be typed twice: once in the ERP, once here
// (name, short code, phone, review link). When the two drifted — a
// rename in the ERP, a placeholder phone left here — messages went
// out with the wrong shop phone or were filed under no store at all.
// The ERP now sends this event whenever a store is created, renamed
// or changed, through the same signed queue as every message.
//
// Matching, in order: the short code (the ERP's bill prefix, which
// the ERP never reuses), then the store's current or previous name.
// Nothing is ever deleted: a store closed in the ERP is marked
// inactive here.
// ============================================================

import type { ErpEventOutcome, ErpProcessContext } from './process';

/** Same as process.ts' normalizeStoreKey (kept here so the two files do not import each other at run time). */
const normalizeStoreKey = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface ErpStore {
  erpStoreId?: string;
  name: string;
  code: string;
  phone: string | null;
  reviewUrl: string | null;
  active: boolean;
  previousName: string | null;
}

/** The store carried by the event, or null when it is unusable. */
export function extractStore(data: Record<string, unknown>): ErpStore | null {
  const s = (data?.store ?? null) as Record<string, unknown> | null;
  if (!s || typeof s !== 'object') return null;
  const name = String(s.name ?? '').trim();
  const code = String(s.code ?? '').trim().toUpperCase();
  if (!name || !/^[A-Z0-9]{1,10}$/.test(code)) return null;
  const phone = String(s.phone ?? '').trim();
  const review = String(s.reviewUrl ?? '').trim();
  return {
    erpStoreId: s.erpStoreId ? String(s.erpStoreId) : undefined,
    name: name.slice(0, 80),
    code,
    // a placeholder (all zeros) is not a phone number
    phone: phone && !/^[0\s+-]*$/.test(phone) ? phone.slice(0, 20) : null,
    reviewUrl: /^https?:\/\/\S+$/i.test(review) ? review.slice(0, 500) : null,
    active: s.active !== false,
    previousName: s.previousName ? String(s.previousName).trim() : null,
  };
}

export interface StoreRow { id: string; name: string; code: string; phone?: string | null; review_url?: string | null; active?: boolean }

/** Which existing store this is: by short code, then by its current or previous name. */
export function matchErpStore(stores: StoreRow[], s: ErpStore): StoreRow | null {
  const code = s.code.toLowerCase();
  const byCode = stores.find((r) => String(r.code ?? '').toLowerCase() === code);
  if (byCode) return byCode;
  const keys = [s.name, s.previousName].filter(Boolean).map((x) => normalizeStoreKey(String(x)));
  return stores.find((r) => keys.includes(normalizeStoreKey(String(r.name ?? ''))) || keys.includes(normalizeStoreKey(String(r.code ?? '')))) ?? null;
}

export async function upsertStoreFromErp(ctx: ErpProcessContext, data: Record<string, unknown>): Promise<ErpEventOutcome> {
  const s = extractStore(data);
  if (!s) return { status: 'skipped', detail: 'store event carries no usable store (name and short code are needed)' };

  const { data: rows, error } = await ctx.db
    .from('stores')
    .select('id, name, code, phone, review_url, active')
    .eq('account_id', ctx.accountId);
  if (error) throw new Error(`reading stores: ${error.message}`);

  const hit = matchErpStore((rows ?? []) as StoreRow[], s);
  const fields = { name: s.name, code: s.code, phone: s.phone, review_url: s.reviewUrl, active: s.active };
  if (hit) {
    const { error: upErr } = await ctx.db.from('stores').update(fields).eq('id', hit.id).eq('account_id', ctx.accountId);
    if (upErr) throw new Error(`updating store ${hit.name}: ${upErr.message}`);
    const what = hit.name !== s.name ? `renamed "${hit.name}" → "${s.name}"` : `updated "${s.name}"`;
    return { status: 'done', detail: `store ${what} (${s.code})${s.active ? '' : ' — closed'}` };
  }
  const { error: insErr } = await ctx.db.from('stores').insert({ account_id: ctx.accountId, ...fields });
  if (insErr) throw new Error(`creating store ${s.name}: ${insErr.message}`);
  return { status: 'done', detail: `store created "${s.name}" (${s.code})` };
}
