/** Money formatting for wallets and plan prices (migration 064). */

import type { BillingCurrency } from '@/lib/platform/types';

const LOCALE: Record<BillingCurrency, string> = { INR: 'en-IN', USD: 'en-US' };

/**
 * "₹1,25,000.50" / "$1,250.50". Per-message prices can carry up to four
 * decimals ("₹0.7850"), so pass `maxDigits: 4` for those.
 */
export function formatMoney(
  value: number | string | null | undefined,
  currency: BillingCurrency,
  maxDigits = 2,
): string {
  const amount = Number(value) || 0;
  return new Intl.NumberFormat(LOCALE[currency] ?? 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: maxDigits,
  }).format(amount);
}

/** Parse a money input ("1,250.50", " 99 ") into a number, or null. */
export function parseMoneyInput(raw: unknown, maxDigits = 2): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? round(raw, maxDigits) : null;
  }
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[,\s]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? round(n, maxDigits) : null;
}

function round(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
