/** Shaping billing_quote() / billing_create_payment() results (066). */

import { BILLING_REASON_KEYS, type BillingPeriod, type PlanQuote } from '@/lib/platform/types';

const num = (v: unknown) => (v === undefined || v === null ? undefined : Number(v));

export function normalizeQuote(raw: unknown): PlanQuote {
  const q = (raw ?? {}) as Record<string, unknown>;
  return {
    ok: q.ok === true,
    reason: typeof q.reason === 'string' ? q.reason : undefined,
    opens_at: typeof q.opens_at === 'string' ? q.opens_at : undefined,
    mode: q.mode === 'renew' ? 'renew' : q.mode === 'subscribe' ? 'subscribe' : undefined,
    stage: q.stage === 'renewal' ? 'renewal' : q.stage === 'new' ? 'new' : undefined,
    currency: q.currency === 'USD' ? 'USD' : q.currency === 'INR' ? 'INR' : undefined,
    plan_name: typeof q.plan_name === 'string' ? q.plan_name : undefined,
    period: typeof q.period === 'string' ? (q.period as BillingPeriod) : undefined,
    price: num(q.price),
    discount: num(q.discount),
    total: num(q.total),
    promo_code: typeof q.promo_code === 'string' ? q.promo_code : undefined,
    percent_off: num(q.percent_off),
  };
}

/** The Api.billing.* key that explains a refusal. */
export function quoteErrorKey(reason: string | undefined): string {
  return BILLING_REASON_KEYS[reason ?? ''] ?? 'updateFailed';
}
