/**
 * Billing-cycle rules (migration 066), mirrored from the database so
 * the screens can explain them. The database is the authority: these
 * only decide what to show.
 */

import type {
  BillingCurrency,
  BillingPeriod,
  BillingPlan,
  PlanPeriodPriceField,
} from '@/lib/platform/types';

export const PERIOD_MONTHS: Record<BillingPeriod, 1 | 3 | 6 | 12> = {
  monthly: 1,
  quarterly: 3,
  half_yearly: 6,
  yearly: 12,
};

/** Days before the period ends from which the next cycle can be paid. */
export const RENEW_WINDOW_DAYS: Record<BillingPeriod, number> = {
  monthly: 5,
  quarterly: 10,
  half_yearly: 15,
  yearly: 30,
};

/** Grace days after the period ends, while the CRM keeps working. */
export const GRACE_DAYS: Record<BillingPeriod, number> = {
  monthly: 2,
  quarterly: 3,
  half_yearly: 7,
  yearly: 10,
};

/** One-off extra grace days when the wallet holds a little money. */
export const GRACE_EXTRA_DAYS: Record<BillingPeriod, number> = {
  monthly: 1,
  quarterly: 2,
  half_yearly: 3,
  yearly: 5,
};

/** A wallet above this earns the extra grace days. */
export const WALLET_FLOOR: Record<BillingCurrency, number> = { INR: 5, USD: 0.1 };

const DAY_MS = 86_400_000;

export function priceField(period: BillingPeriod, currency: BillingCurrency): PlanPeriodPriceField {
  return `price_${PERIOD_MONTHS[period]}m_${currency === 'USD' ? 'usd' : 'inr'}` as PlanPeriodPriceField;
}

/** The plan's price for a period, or null when that period isn't offered. */
export function periodPrice(
  plan: Pick<BillingPlan, PlanPeriodPriceField>,
  period: BillingPeriod,
  currency: BillingCurrency,
): number | null {
  const v = plan[priceField(period, currency)];
  return v === null || v === undefined ? null : Number(v);
}

/** The periods a plan is sold for in a currency, shortest first. */
export function offeredPeriods(
  plan: Pick<BillingPlan, PlanPeriodPriceField>,
  currency: BillingCurrency,
): BillingPeriod[] {
  return (Object.keys(PERIOD_MONTHS) as BillingPeriod[]).filter(
    (p) => periodPrice(plan, p, currency) !== null,
  );
}

/** When paying for the next cycle becomes possible. */
export function renewWindowOpensAt(periodEnd: string | Date, period: BillingPeriod): Date {
  return new Date(new Date(periodEnd).getTime() - RENEW_WINDOW_DAYS[period] * DAY_MS);
}

export interface RenewalState {
  /** The client may pay for the next cycle now. */
  canRenew: boolean;
  /** Set while the window hasn't opened yet. */
  opensAt: Date | null;
  /** Inside the window, before the period ends. */
  inWindow: boolean;
}

export function renewalState(
  status: string,
  periodEnd: string | null,
  period: BillingPeriod | null,
  now: Date = new Date(),
): RenewalState {
  if (status === 'grace' || status === 'expired') {
    return { canRenew: true, opensAt: null, inWindow: false };
  }
  if (status !== 'active' || !periodEnd) return { canRenew: false, opensAt: null, inWindow: false };
  const opens = renewWindowOpensAt(periodEnd, period ?? 'monthly');
  const open = now >= opens;
  return {
    canRenew: open,
    opensAt: open ? null : opens,
    inWindow: open && now < new Date(periodEnd),
  };
}

/** Whether the wallet alone will renew the plan when the period ends. */
export function walletCoversRenewal(
  balance: number,
  plan: Pick<BillingPlan, PlanPeriodPriceField> | null,
  period: BillingPeriod | null,
  currency: BillingCurrency,
): boolean {
  if (!plan || !period) return false;
  const price = periodPrice(plan, period, currency);
  return price !== null && balance >= price;
}
