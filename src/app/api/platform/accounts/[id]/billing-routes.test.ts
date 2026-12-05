import { beforeEach, describe, expect, it, vi } from 'vitest';

// ---- state the mocks read -------------------------------------------------
let isPlatformAdmin = true;
let rpcResult: { data: unknown; error: unknown } = { data: null, error: null };
let accountExists = true;
let billingRow: { currency: string; wallet_balance: number } | null = null;
const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
const upserts: Record<string, unknown>[] = [];

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'admin-1' } } })) },
  })),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return rpcResult;
    }),
    from: vi.fn((table: string) => {
      const b: Record<string, unknown> = {};
      b.select = vi.fn(() => b);
      b.eq = vi.fn(() => b);
      b.upsert = vi.fn(async (row: Record<string, unknown>) => {
        upserts.push(row);
        return { error: null };
      });
      b.maybeSingle = vi.fn(async () => {
        if (table === 'platform_admins') return { data: isPlatformAdmin ? { user_id: 'admin-1' } : null, error: null };
        if (table === 'accounts') return { data: accountExists ? { id: ACCT } : null, error: null };
        if (table === 'account_billing') return { data: billingRow, error: null };
        return { data: null, error: null };
      });
      return b;
    }),
  })),
}));

const ACCT = 'aaaaaaaa-0000-0000-0000-000000000009';
const PLAN = 'bbbbbbbb-0000-0000-0000-000000000001';

import { POST as walletPOST } from './wallet/route';
import { PUT as planPUT } from './plan/route';
import { PATCH as billingPATCH } from './billing/route';

const ctx = (id = ACCT) => ({ params: Promise.resolve({ id }) });
const req = (body: unknown) => new Request('http://x', { method: 'POST', body: JSON.stringify(body) });

beforeEach(() => {
  isPlatformAdmin = true;
  accountExists = true;
  billingRow = null;
  rpcResult = { data: null, error: null };
  rpcCalls.length = 0;
  upserts.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('POST /api/platform/accounts/[id]/wallet', () => {
  it('403s for a non platform admin', async () => {
    isPlatformAdmin = false;
    expect((await walletPOST(req({ kind: 'topup', amount: 5 }), ctx())).status).toBe(403);
    expect(rpcCalls).toHaveLength(0);
  });

  it('credits a top-up as a positive amount, recording who did it', async () => {
    rpcResult = { data: [{ ok: true, balance: 500, transaction_id: 't1' }], error: null };
    const res = await walletPOST(req({ kind: 'topup', amount: '500', note: 'UPI' }), ctx());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ balance: 500, transaction_id: 't1' });
    expect(rpcCalls[0].args).toMatchObject({
      p_account_id: ACCT,
      p_amount: 500,
      p_kind: 'topup',
      p_description: 'UPI',
      p_created_by: 'admin-1',
      p_allow_negative: false,
    });
  });

  it('debits a deduction and refuses to go below zero', async () => {
    rpcResult = { data: [{ ok: false, balance: 10, transaction_id: null }], error: null };
    const res = await walletPOST(req({ kind: 'deduction', amount: 50, note: 'fix' }), ctx());
    expect(res.status).toBe(409);
    expect(rpcCalls[0].args.p_amount).toBe(-50);
  });

  it('400s on a bad body and 404s on an unknown account', async () => {
    expect((await walletPOST(req({ kind: 'deduction', amount: 5 }), ctx())).status).toBe(400);
    accountExists = false;
    expect((await walletPOST(req({ kind: 'topup', amount: 5 }), ctx())).status).toBe(404);
    expect((await walletPOST(req({ kind: 'topup', amount: 5 }), ctx('nope'))).status).toBe(404);
    expect(rpcCalls).toHaveLength(0);
  });
});

describe('PUT /api/platform/accounts/[id]/plan', () => {
  it('assigns a plan, charging by default', async () => {
    rpcResult = { data: [{ ok: true, reason: null }], error: null };
    const res = await planPUT(req({ plan_id: PLAN, period: 'half_yearly' }), ctx());
    expect(res.status).toBe(200);
    expect(rpcCalls[0]).toEqual({
      fn: 'billing_assign_plan',
      args: {
        p_account_id: ACCT,
        p_plan_id: PLAN,
        p_period: 'half_yearly',
        p_charge: true,
        p_admin: 'admin-1',
        p_code: null,
      },
    });
  });

  it('maps the database reasons to statuses', async () => {
    const body = { plan_id: PLAN, period: 'monthly' };
    rpcResult = { data: [{ ok: false, reason: 'insufficient_balance' }], error: null };
    expect((await planPUT(req(body), ctx())).status).toBe(409);
    rpcResult = { data: [{ ok: false, reason: 'plan_not_found' }], error: null };
    expect((await planPUT(req(body), ctx())).status).toBe(400);
    rpcResult = { data: [{ ok: false, reason: 'period_not_offered' }], error: null };
    expect((await planPUT(req(body), ctx())).status).toBe(400);
    rpcResult = { data: [{ ok: false, reason: 'promo_new_only' }], error: null };
    expect((await planPUT(req(body), ctx())).status).toBe(400);
    rpcResult = { data: [{ ok: false, reason: 'account_not_found' }], error: null };
    expect((await planPUT(req(body), ctx())).status).toBe(404);
  });

  it('needs a period when assigning, not when removing', async () => {
    expect((await planPUT(req({ plan_id: PLAN }), ctx())).status).toBe(400);
    rpcResult = { data: [{ ok: true, reason: null }], error: null };
    expect((await planPUT(req({ plan_id: null }), ctx())).status).toBe(200);
  });
});

describe('PATCH /api/platform/accounts/[id]/billing', () => {
  it('changes the currency while the wallet is empty', async () => {
    billingRow = { currency: 'INR', wallet_balance: 0 };
    const res = await billingPATCH(req({ currency: 'USD' }), ctx());
    expect(res.status).toBe(200);
    expect(upserts[0]).toMatchObject({ account_id: ACCT, currency: 'USD' });
  });

  it('refuses to change the currency of a wallet with money in it', async () => {
    billingRow = { currency: 'INR', wallet_balance: 120 };
    const res = await billingPATCH(req({ currency: 'USD' }), ctx());
    expect(res.status).toBe(409);
    expect(upserts).toHaveLength(0);
  });

  it('toggles auto-renew regardless of balance', async () => {
    billingRow = { currency: 'INR', wallet_balance: 120 };
    expect((await billingPATCH(req({ auto_renew: false }), ctx())).status).toBe(200);
    expect(upserts[0]).toMatchObject({ auto_renew: false });
  });
});
