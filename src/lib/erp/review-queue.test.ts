// ============================================================
// The review queue's one rule worth a test without a database:
// what makes an order unique.
//
// If two different orders share a key they collide on one queue row
// and one customer never gets asked. If one order produces two keys
// the same customer gets asked twice. Both are silent.
// ============================================================

import { describe, expect, it } from 'vitest';

import {
  inShopHours,
  resolveReviewUrl,
  REVIEW_LATE_DAYS,
  reviewLateCutoff,
  reviewOrderKey,
  skipLateReviewRequests,
} from './review-queue';

describe('reviewOrderKey', () => {
  it('prefers the bill number', () => {
    expect(reviewOrderKey({ billNo: 'TH-0001', erpOrderId: 'o-1' })).toBe('TH-0001');
  });

  it('falls back to the order id when there is no bill yet', () => {
    // An order can be delivered before it is billed. Keying on an
    // empty string would collapse every such order in the account
    // onto one queue row.
    expect(reviewOrderKey({ erpOrderId: 'o-1' })).toBe('o-1');
    expect(reviewOrderKey({ billNo: '', erpOrderId: 'o-1' })).toBe('o-1');
    expect(reviewOrderKey({ billNo: '   ', erpOrderId: 'o-1' })).toBe('o-1');
  });

  it('returns null when the order has no identifier at all', () => {
    // The caller queues nothing in this case, rather than inventing
    // a key that would collide with the next such order.
    expect(reviewOrderKey({})).toBeNull();
    expect(reviewOrderKey({ billNo: '', erpOrderId: '' })).toBeNull();
    expect(reviewOrderKey({ billNo: 42, erpOrderId: null })).toBeNull();
  });

  it('trims surrounding space so one order yields one key', () => {
    expect(reviewOrderKey({ billNo: ' TH-0001 ' })).toBe('TH-0001');
  });
});

describe('resolveReviewUrl', () => {
  const ACCOUNT = 'https://g.page/r/account';
  const STORE = 'https://g.page/r/bahadurgarh';

  it('sends the customer to the branch that served them', () => {
    // The whole point: a Bahadurgarh customer's review belongs on
    // Bahadurgarh's listing, not on the account-wide one.
    expect(resolveReviewUrl(STORE, ACCOUNT)).toBe(STORE);
  });

  it('falls back to the account link while a branch has none', () => {
    // This is what makes a staged rollout work — the links can be
    // collected one branch at a time.
    expect(resolveReviewUrl(null, ACCOUNT)).toBe(ACCOUNT);
    expect(resolveReviewUrl('', ACCOUNT)).toBe(ACCOUNT);
    expect(resolveReviewUrl('   ', ACCOUNT)).toBe(ACCOUNT);
  });

  it('uses the store link even when the account has none', () => {
    // The ordering bug this guards: checking the account-wide link
    // first would skip a branch that has its own listing while the
    // account field sits empty.
    expect(resolveReviewUrl(STORE, null)).toBe(STORE);
    expect(resolveReviewUrl(STORE, '')).toBe(STORE);
  });

  it('is null when neither exists, so the caller can skip', () => {
    expect(resolveReviewUrl(null, null)).toBeNull();
    expect(resolveReviewUrl('', '  ')).toBeNull();
    expect(resolveReviewUrl(undefined, undefined)).toBeNull();
  });

  it('trims, so a stray space is not mistaken for a link', () => {
    expect(resolveReviewUrl(`  ${STORE}  `, ACCOUNT)).toBe(STORE);
  });
});

describe('inShopHours', () => {
  // India is UTC+5:30, so 09:00 IST is 03:30 UTC and 20:00 IST is 14:30 UTC.
  it('is open from 09:00 India time', () => {
    expect(inShopHours(new Date('2026-12-05T03:29:00Z'))).toBe(false);
    expect(inShopHours(new Date('2026-12-05T03:30:00Z'))).toBe(true);
  });
  it('closes at 20:00 India time', () => {
    expect(inShopHours(new Date('2026-12-05T14:29:00Z'))).toBe(true);
    expect(inShopHours(new Date('2026-12-05T14:30:00Z'))).toBe(false);
  });
  it('never at night', () => {
    expect(inShopHours(new Date('2026-12-05T20:00:00Z'))).toBe(false); // 01:30 IST
  });
});

describe('too-late review requests', () => {
  it('counts back REVIEW_LATE_DAYS from now', () => {
    const now = new Date('2026-12-05T06:00:00Z');
    expect(reviewLateCutoff(now).toISOString()).toBe(
      new Date(now.getTime() - REVIEW_LATE_DAYS * 86_400_000).toISOString(),
    );
  });

  it('marks only pending rows older than the cutoff as skipped, with the reason', async () => {
    // A tiny stand-in for the Supabase query builder: records the filters.
    const calls: Record<string, unknown> = {};
    const chain = {
      update(v: unknown) { calls.update = v; return chain; },
      eq(k: string, v: unknown) { calls[`eq:${k}`] = v; return chain; },
      lt(k: string, v: unknown) { calls[`lt:${k}`] = v; return chain; },
      select() { return Promise.resolve({ data: [{ id: 'a' }, { id: 'b' }], error: null }); },
    };
    const db = { from(t: string) { calls.table = t; return chain; } };
    const now = new Date('2026-12-05T06:00:00Z');
    const n = await skipLateReviewRequests(db as never, now);
    expect(n).toBe(2);
    expect(calls.table).toBe('erp_review_queue');
    expect(calls['eq:status']).toBe('pending');
    expect(calls['lt:due_at']).toBe(reviewLateCutoff(now).toISOString());
    expect((calls.update as { status: string; detail: string }).status).toBe('skipped');
    expect((calls.update as { detail: string }).detail).toMatch(/too late/);
  });

  it('drops nothing (and does not throw) when the update fails', async () => {
    const chain = {
      update() { return chain; }, eq() { return chain; }, lt() { return chain; },
      select() { return Promise.resolve({ data: null, error: { message: 'boom' } }); },
    };
    const db = { from() { return chain; } };
    expect(await skipLateReviewRequests(db as never)).toBe(0);
  });
});
