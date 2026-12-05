/**
 * Request-body validation for the billing routes (migrations 064–066).
 * Pure: each parser answers the clean value or an error key under
 * `Api.billing.*`.
 */

import { parseMoneyInput } from './money';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';
import {
  BILLING_CURRENCIES,
  BILLING_PERIODS,
  PLAN_PERIOD_PRICE_FIELDS,
  PROMO_APPLIES_TO,
  type BillingCurrency,
  type BillingPeriod,
  type PlanPeriodPriceField,
  type PromoAppliesTo,
} from '@/lib/platform/types';

export const MAX_WALLET_ADJUSTMENT = 10_000_000;
export const MAX_PLAN_PRICE = 10_000_000;
export const MAX_MESSAGE_PRICE = 10_000;
export const NOTE_MAX = 200;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const fail = <T>(error: string): Parsed<T> => ({ ok: false, error });
const obj = (body: unknown): Record<string, unknown> | null =>
  body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

export function isBillingPeriod(v: unknown): v is BillingPeriod {
  return BILLING_PERIODS.includes(v as BillingPeriod);
}

// ---- Wallet top-up / deduction ---------------------------------------

export interface WalletAdjustment {
  kind: 'topup' | 'deduction';
  amount: number;
  note: string | null;
}

export function parseWalletAdjustment(body: unknown): Parsed<WalletAdjustment> {
  const b = obj(body);
  if (!b) return fail('invalidBody');
  if (b.kind !== 'topup' && b.kind !== 'deduction') return fail('invalidKind');
  const amount = parseMoneyInput(b.amount, 2);
  if (amount === null || amount <= 0 || amount > MAX_WALLET_ADJUSTMENT) return fail('invalidAmount');
  if (b.note !== undefined && b.note !== null && typeof b.note !== 'string') return fail('invalidBody');
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, NOTE_MAX) : '';
  if (b.kind === 'deduction' && !note) return fail('noteRequired');
  return { ok: true, value: { kind: b.kind, amount, note: note || null } };
}

// ---- Promo code text ----------------------------------------------------

export const PROMO_CODE_RE = /^[A-Z0-9_-]{3,32}$/;

/** Upper-cased, trimmed code; null when blank. */
export function normalizePromoCode(v: string): string | null {
  const c = v.trim().toUpperCase();
  return c ? c : null;
}

/**
 * An optional code from a request body: null when absent or blank,
 * the normalised code when well-formed, undefined when malformed.
 */
export function parseOptionalCode(v: unknown): string | null | undefined {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') return undefined;
  const c = normalizePromoCode(v);
  if (c === null) return null;
  return PROMO_CODE_RE.test(c) ? c : undefined;
}

// ---- Admin: assign / remove a plan -----------------------------------

export interface PlanAssignment {
  planId: string | null;
  period: BillingPeriod | null;
  charge: boolean;
  /** A promo code, normalised; null when none was given. */
  code: string | null;
}

export function parsePlanAssignment(body: unknown): Parsed<PlanAssignment> {
  const b = obj(body);
  if (!b) return fail('invalidBody');
  if (b.plan_id !== null && !isUuid(b.plan_id)) return fail('invalidPlan');
  if (b.charge !== undefined && typeof b.charge !== 'boolean') return fail('invalidBody');
  const code = parseOptionalCode(b.code);
  if (code === undefined) return fail('invalidCode');
  if (b.plan_id === null) {
    if (code) return fail('invalidBody');
    return { ok: true, value: { planId: null, period: null, charge: false, code: null } };
  }
  if (!isBillingPeriod(b.period)) return fail('invalidPeriod');
  return {
    ok: true,
    value: { planId: b.plan_id as string, period: b.period, charge: b.charge !== false, code },
  };
}

// ---- Admin: billing settings (currency, auto-renew) -------------------

export interface BillingSettings {
  currency?: BillingCurrency;
  auto_renew?: boolean;
}

export function parseBillingSettings(body: unknown): Parsed<BillingSettings> {
  const b = obj(body);
  if (!b) return fail('invalidBody');
  const out: BillingSettings = {};
  if (b.currency !== undefined) {
    if (!BILLING_CURRENCIES.includes(b.currency as BillingCurrency)) return fail('invalidCurrency');
    out.currency = b.currency as BillingCurrency;
  }
  if (b.auto_renew !== undefined) {
    if (typeof b.auto_renew !== 'boolean') return fail('invalidBody');
    out.auto_renew = b.auto_renew;
  }
  if (Object.keys(out).length === 0) return fail('invalidBody');
  return { ok: true, value: out };
}

// ---- Admin: plan create / edit ------------------------------------------

export const PLAN_MESSAGE_FIELDS = [
  'msg_marketing_inr',
  'msg_marketing_usd',
  'msg_utility_inr',
  'msg_utility_usd',
  'msg_authentication_inr',
  'msg_authentication_usd',
] as const;

export type PlanInput = {
  name?: string;
  description?: string | null;
  is_active?: boolean;
} & Partial<Record<PlanPeriodPriceField, number | null>> &
  Partial<Record<(typeof PLAN_MESSAGE_FIELDS)[number], number>>;

/**
 * Validate a plan. `partial` (PATCH) accepts any subset; otherwise
 * (POST) a name is required. Period prices may be null (period not
 * offered); a new plan needs at least one period priced.
 */
export function parsePlanInput(body: unknown, partial: boolean): Parsed<PlanInput> {
  const b = obj(body);
  if (!b) return fail('invalidBody');
  const out: PlanInput = {};

  if (b.name !== undefined || !partial) {
    if (typeof b.name !== 'string' || !b.name.trim() || b.name.trim().length > 80) {
      return fail('invalidPlanName');
    }
    out.name = b.name.trim();
  }
  if (b.description !== undefined) {
    if (b.description !== null && typeof b.description !== 'string') return fail('invalidBody');
    const d = typeof b.description === 'string' ? b.description.trim().slice(0, 500) : '';
    out.description = d || null;
  }
  if (b.is_active !== undefined) {
    if (typeof b.is_active !== 'boolean') return fail('invalidBody');
    out.is_active = b.is_active;
  }
  for (const key of PLAN_PERIOD_PRICE_FIELDS) {
    const raw = b[key];
    if (raw === undefined) {
      if (!partial) out[key] = null;
      continue;
    }
    if (raw === null || raw === '') {
      out[key] = null;
      continue;
    }
    const v = parseMoneyInput(raw, 2);
    if (v === null || v < 0 || v > MAX_PLAN_PRICE) return fail('invalidPrice');
    out[key] = v;
  }
  if (!partial && PLAN_PERIOD_PRICE_FIELDS.every((k) => out[k] === null)) {
    return fail('noPeriodPriced');
  }
  for (const key of PLAN_MESSAGE_FIELDS) {
    if (b[key] === undefined && partial) continue;
    const v = b[key] === undefined ? 0 : parseMoneyInput(b[key], 4);
    if (v === null || v < 0 || v > MAX_MESSAGE_PRICE) return fail('invalidPrice');
    out[key] = v;
  }
  if (partial && Object.keys(out).length === 0) return fail('invalidBody');
  return { ok: true, value: out };
}

// ---- Admin: promo codes (065) --------------------------------------------

export interface PromoInput {
  code?: string;
  description?: string | null;
  percent_off?: number;
  applies_to?: PromoAppliesTo;
  plan_ids?: string[] | null;
  max_redemptions?: number | null;
  expires_at?: string | null;
  is_active?: boolean;
}

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/**
 * Validate a promo code. POST (`partial` false) needs code and
 * percent_off. The code and percentage are fixed once created (clients
 * may already have used it); PATCH may change who it applies to, the
 * plans, the limit, the expiry, the note and whether it is on.
 */
export function parsePromoInput(body: unknown, partial: boolean): Parsed<PromoInput> {
  const b = obj(body);
  if (!b) return fail('invalidBody');
  const out: PromoInput = {};

  if (!partial) {
    const code = typeof b.code === 'string' ? normalizePromoCode(b.code) : null;
    if (!code || !PROMO_CODE_RE.test(code)) return fail('invalidCode');
    out.code = code;
    if (!isInt(b.percent_off, 1, 100)) return fail('invalidPercent');
    out.percent_off = b.percent_off;
  } else if (b.code !== undefined || b.percent_off !== undefined) {
    return fail('promoImmutable');
  }

  if (b.applies_to !== undefined || !partial) {
    const a = b.applies_to ?? 'both';
    if (!PROMO_APPLIES_TO.includes(a as PromoAppliesTo)) return fail('invalidAppliesTo');
    out.applies_to = a as PromoAppliesTo;
  }
  if (b.description !== undefined) {
    if (b.description !== null && typeof b.description !== 'string') return fail('invalidBody');
    const d = typeof b.description === 'string' ? b.description.trim().slice(0, 200) : '';
    out.description = d || null;
  }
  if (b.plan_ids !== undefined) {
    if (b.plan_ids === null) {
      out.plan_ids = null;
    } else if (!Array.isArray(b.plan_ids) || b.plan_ids.length > 50 || !b.plan_ids.every(isUuid)) {
      return fail('invalidPlan');
    } else {
      out.plan_ids = b.plan_ids.length ? Array.from(new Set(b.plan_ids as string[])) : null;
    }
  }
  if (b.max_redemptions !== undefined) {
    if (b.max_redemptions !== null && !isInt(b.max_redemptions, 1, 1_000_000)) {
      return fail('invalidMaxRedemptions');
    }
    out.max_redemptions = b.max_redemptions as number | null;
  }
  if (b.expires_at !== undefined) {
    if (b.expires_at === null || b.expires_at === '') {
      out.expires_at = null;
    } else if (typeof b.expires_at !== 'string' || Number.isNaN(Date.parse(b.expires_at))) {
      return fail('invalidExpiry');
    } else {
      out.expires_at = new Date(b.expires_at).toISOString();
    }
  }
  if (b.is_active !== undefined) {
    if (typeof b.is_active !== 'boolean') return fail('invalidBody');
    out.is_active = b.is_active;
  }
  if (partial && Object.keys(out).length === 0) return fail('invalidBody');
  return { ok: true, value: out };
}

// ---- Client: quote / checkout --------------------------------------------

export interface CheckoutInput {
  planId: string;
  period: BillingPeriod;
  code: string | null;
  /** E.164 digits, when the body carried a phone number. */
  phone: string | null;
}

export function parseCheckoutBody(body: unknown): Parsed<CheckoutInput> {
  const b = obj(body);
  if (!b) return fail('invalidBody');
  if (!isUuid(b.plan_id)) return fail('invalidPlan');
  if (!isBillingPeriod(b.period)) return fail('invalidPeriod');
  const code = parseOptionalCode(b.code);
  if (code === undefined) return fail('invalidCode');
  let phone: string | null = null;
  if (b.phone !== undefined && b.phone !== null && b.phone !== '') {
    phone = typeof b.phone === 'string' ? parseInternationalPhone(b.phone) : null;
    if (!phone) return fail('invalidPhone');
  }
  return { ok: true, value: { planId: b.plan_id, period: b.period, code, phone } };
}

export function parsePhoneBody(body: unknown): Parsed<string> {
  const b = obj(body);
  if (!b || typeof b.phone !== 'string') return fail('invalidPhone');
  const phone = parseInternationalPhone(b.phone);
  return phone ? { ok: true, value: phone } : fail('invalidPhone');
}
