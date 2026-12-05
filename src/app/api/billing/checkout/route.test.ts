import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ACCT = 'aaaaaaaa-0000-0000-0000-000000000009';
const PLAN = 'bbbbbbbb-0000-0000-0000-000000000001';
const PAY = 'cccccccc-0000-0000-0000-000000000001';

let phone: string | null = '919876543210';
let rpcResult: { data: unknown; error: unknown } = { data: null, error: null };
let paymentRow: Record<string, unknown> | null = null;
const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
const updates: { table: string; row: Record<string, unknown> }[] = [];

const db = {
  rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
    rpcCalls.push({ fn, args });
    return fn === 'billing_complete_payment' ? { data: { ok: true, period_end: '2027-01-01' }, error: null } : rpcResult;
  }),
  from: vi.fn((table: string) => {
    const b: Record<string, unknown> = {};
    b.select = vi.fn(() => b);
    b.eq = vi.fn(() => b);
    b.update = vi.fn((row: Record<string, unknown>) => {
      updates.push({ table, row });
      return b;
    });
    b.maybeSingle = vi.fn(async () => ({ data: paymentRow, error: null }));
    b.then = (resolve: (v: unknown) => void) => resolve({ error: null });
    return b;
  }),
};

vi.mock('@/lib/billing/actor', () => ({
  requireBillingActor: vi.fn(async () => ({
    userId: 'user-1',
    accountId: ACCT,
    role: 'owner',
    accountName: 'Acme',
    billingPhone: phone,
    suspendedForBilling: false,
    db,
  })),
}));
vi.mock('@/lib/rate-limit', async (orig) => ({
  ...(await orig<typeof import('@/lib/rate-limit')>()),
  checkRateLimit: () => ({ success: true }),
}));

import { POST as checkout } from './route';
import { POST as verify } from './verify/route';

const req = (body: unknown) => new Request('http://x', { method: 'POST', body: JSON.stringify(body) });
const saved = { ...process.env };

beforeEach(() => {
  phone = '919876543210';
  paymentRow = null;
  rpcCalls.length = 0;
  updates.length = 0;
  delete process.env.RAZORPAY_KEY_ID;
  delete process.env.RAZORPAY_KEY_SECRET;
  process.env.PAYMENTS_DUMMY = 'true';
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  process.env = { ...saved };
});

describe('POST /api/billing/checkout', () => {
  it('activates at once when a code makes it free', async () => {
    rpcResult = { data: { ok: true, mode: 'subscribe', total: 0, price: 99, payment_id: PAY, status: 'paid' }, error: null };
    const res = await checkout(req({ plan_id: PLAN, period: 'monthly', code: 'free100' }));
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe('paid');
    expect(rpcCalls[0]).toEqual({
      fn: 'billing_create_payment',
      args: {
        p_account_id: ACCT,
        p_plan_id: PLAN,
        p_period: 'monthly',
        p_code: 'FREE100',
        p_user: 'user-1',
        p_provider: 'razorpay',
      },
    });
  });

  it('opens a (dummy) Razorpay order for a partial amount', async () => {
    rpcResult = {
      data: { ok: true, mode: 'subscribe', currency: 'INR', price: 99, discount: 49.5, total: 49.5, payment_id: PAY, status: 'created' },
      error: null,
    };
    const res = await checkout(req({ plan_id: PLAN, period: 'monthly', code: 'LAUNCH50' }));
    const body = await res.json();
    expect(body).toMatchObject({ status: 'created', mode: 'dummy', amount_minor: 4950, payment_id: PAY });
    expect(updates).toContainEqual({ table: 'payments', row: { provider_order_id: body.order_id } });
  });

  it('explains a refused code or a closed renewal window', async () => {
    rpcResult = { data: { ok: false, reason: 'promo_new_only' }, error: null };
    expect((await checkout(req({ plan_id: PLAN, period: 'monthly', code: 'LAUNCH50' }))).status).toBe(400);
    rpcResult = { data: { ok: false, reason: 'renew_not_open', opens_at: '2026-12-26' }, error: null };
    expect((await checkout(req({ plan_id: PLAN, period: 'monthly' }))).status).toBe(409);
  });

  it('needs a WhatsApp number the first time, and saves one given', async () => {
    phone = null;
    expect((await checkout(req({ plan_id: PLAN, period: 'monthly' }))).status).toBe(400);
    rpcResult = { data: { ok: true, total: 0, payment_id: PAY, status: 'paid' }, error: null };
    await checkout(req({ plan_id: PLAN, period: 'monthly', phone: '+91 90000 00000' }));
    expect(updates).toContainEqual({ table: 'accounts', row: { billing_phone: '919000000000' } });
  });

  it('refuses a paid checkout when payments are off', async () => {
    delete process.env.PAYMENTS_DUMMY;
    rpcResult = { data: { ok: true, total: 99, payment_id: PAY, status: 'created' }, error: null };
    expect((await checkout(req({ plan_id: PLAN, period: 'monthly' }))).status).toBe(503);
    expect(updates).toContainEqual({ table: 'payments', row: { status: 'failed' } });
  });
});

describe('POST /api/billing/checkout/verify', () => {
  it('completes a dummy payment reported as successful', async () => {
    paymentRow = { id: PAY, account_id: ACCT, status: 'created', provider_order_id: 'order_dummy_1' };
    const res = await verify(req({ payment_id: PAY, simulate: 'success' }));
    expect((await res.json()).status).toBe('paid');
    expect(rpcCalls.at(-1)?.fn).toBe('billing_complete_payment');
  });

  it('marks a dummy failure as failed', async () => {
    paymentRow = { id: PAY, account_id: ACCT, status: 'created', provider_order_id: 'order_dummy_1' };
    expect((await (await verify(req({ payment_id: PAY, simulate: 'failure' }))).json()).status).toBe('failed');
    expect(rpcCalls).toHaveLength(0);
  });

  it("never completes another workspace's payment", async () => {
    paymentRow = { id: PAY, account_id: 'someone-else', status: 'created' };
    expect((await verify(req({ payment_id: PAY, simulate: 'success' }))).status).toBe(404);
  });

  it('rejects a bad signature in live mode', async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_x';
    process.env.RAZORPAY_KEY_SECRET = 'secret';
    paymentRow = { id: PAY, account_id: ACCT, status: 'created', provider_order_id: 'order_1' };
    const res = await verify(
      req({ payment_id: PAY, razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_1', razorpay_signature: 'bad' }),
    );
    expect(res.status).toBe(400);
    expect(rpcCalls).toHaveLength(0);
  });
});
