/**
 * Razorpay, server side.
 *
 * Three modes, chosen by environment variables:
 *   live   — RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are set: real
 *            orders through api.razorpay.com, and the checkout's
 *            signature is verified with the key secret.
 *   dummy  — PAYMENTS_DUMMY=true (and no live keys): no money moves.
 *            The checkout shows a test dialog and any "payment" the
 *            client reports as successful is accepted. For testing
 *            only — anyone signed in can activate a plan for free.
 *   off    — neither: paid checkouts are refused (free codes still work).
 *
 * The live path follows Razorpay's documented Orders API and checkout
 * signature scheme but hasn't been run against a real account yet.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type PaymentsMode = 'live' | 'dummy' | 'off';

export function paymentsMode(): PaymentsMode {
  if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) return 'live';
  if (process.env.PAYMENTS_DUMMY === 'true') return 'dummy';
  return 'off';
}

/** The public key the browser checkout needs (live mode only). */
export function razorpayKeyId(): string | null {
  return paymentsMode() === 'live' ? (process.env.RAZORPAY_KEY_ID ?? null) : null;
}

/** Amount in the currency's smallest unit (paise / cents). */
export function toMinorUnits(amount: number): number {
  return Math.round(amount * 100);
}

export interface RazorpayOrder {
  orderId: string;
  amountMinor: number;
  currency: string;
}

export async function createOrder(args: {
  amount: number;
  currency: string;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<RazorpayOrder> {
  const amountMinor = toMinorUnits(args.amount);
  const mode = paymentsMode();
  if (mode === 'dummy') {
    return { orderId: `order_dummy_${randomBytes(8).toString('hex')}`, amountMinor, currency: args.currency };
  }
  if (mode === 'off') throw new Error('Payments are not configured');

  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
  const res = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: amountMinor,
      currency: args.currency,
      receipt: args.receipt.slice(0, 40),
      notes: args.notes,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; error?: { description?: string } };
  if (!res.ok || !body.id) {
    throw new Error(`Razorpay order failed: ${body.error?.description ?? res.status}`);
  }
  return { orderId: body.id, amountMinor, currency: args.currency };
}

/** Razorpay's checkout signature: HMAC-SHA256(order_id|payment_id, key secret). */
export function verifySignature(
  orderId: string,
  paymentId: string,
  signature: string,
  secret: string = process.env.RAZORPAY_KEY_SECRET ?? '',
): boolean {
  if (!secret || !orderId || !paymentId || !signature) return false;
  const expected = createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
