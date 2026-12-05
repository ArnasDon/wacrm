import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import { createOrder, paymentsMode, toMinorUnits, verifySignature } from './razorpay';

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe('paymentsMode', () => {
  it('is live with keys, dummy only when asked, otherwise off', () => {
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.PAYMENTS_DUMMY;
    expect(paymentsMode()).toBe('off');
    process.env.PAYMENTS_DUMMY = 'true';
    expect(paymentsMode()).toBe('dummy');
    process.env.RAZORPAY_KEY_ID = 'rzp_test_x';
    process.env.RAZORPAY_KEY_SECRET = 'secret';
    expect(paymentsMode()).toBe('live');
  });
});

describe('orders', () => {
  it('uses the smallest currency unit', () => {
    expect(toMinorUnits(99)).toBe(9900);
    expect(toMinorUnits(49.5)).toBe(4950);
    expect(toMinorUnits(0.1 + 0.2)).toBe(30);
  });
  it('creates a fake order in dummy mode without calling Razorpay', async () => {
    delete process.env.RAZORPAY_KEY_ID;
    process.env.PAYMENTS_DUMMY = 'true';
    const order = await createOrder({ amount: 49.5, currency: 'INR', receipt: 'r1' });
    expect(order.orderId).toMatch(/^order_dummy_[0-9a-f]{16}$/);
    expect(order.amountMinor).toBe(4950);
  });
  it('refuses when payments are off', async () => {
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.PAYMENTS_DUMMY;
    await expect(createOrder({ amount: 1, currency: 'INR', receipt: 'r' })).rejects.toThrow();
  });
});

describe('verifySignature', () => {
  it("checks Razorpay's HMAC of order|payment", () => {
    const sig = createHmac('sha256', 'k').update('order_1|pay_1').digest('hex');
    expect(verifySignature('order_1', 'pay_1', sig, 'k')).toBe(true);
    expect(verifySignature('order_1', 'pay_2', sig, 'k')).toBe(false);
    expect(verifySignature('order_1', 'pay_1', sig, 'other')).toBe(false);
    expect(verifySignature('order_1', 'pay_1', '', 'k')).toBe(false);
  });
});
