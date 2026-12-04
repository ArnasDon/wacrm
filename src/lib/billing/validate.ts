/**
 * Request-body validation for the billing admin routes (migration 064).
 * Pure: each parser answers the clean value or an error key under
 * `Api.billing.*`.
 */

import { parseMoneyInput } from './money';
import {
  BILLING_CURRENCIES,
  BILLING_PERIODS,
  type BillingCurrency,
  type BillingPeriod,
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

// ---- Assign / remove a plan ------------------------------------------

export interface PlanAssignment {
  planId: string | null;
  charge: boolean;
}

export function parsePlanAssignment(body: unknown): Parsed<PlanAssignment> {
  const b = obj(body);
  if (!b) return fail('invalidBody');
  if (b.plan_id !== null && !isUuid(b.plan_id)) return fail('invalidPlan');
  if (b.charge !== undefined && typeof b.charge !== 'boolean') return fail('invalidBody');
  return { ok: true, value: { planId: (b.plan_id as string | null) ?? null, charge: b.charge !== false } };
}

// ---- Billing settings (currency, auto-renew) --------------------------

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

// ---- Plan create / edit ----------------------------------------------

export const PLAN_PRICE_FIELDS = ['price_inr', 'price_usd'] as const;
export const PLAN_MESSAGE_FIELDS = [
  'msg_marketing_inr',
  'msg_marketing_usd',
  'msg_utility_inr',
  'msg_utility_usd',
  'msg_authentication_inr',
  'msg_authentication_usd',
] as const;

export interface PlanInput {
  name?: string;
  description?: string | null;
  billing_period?: BillingPeriod;
  is_active?: boolean;
  price_inr?: number;
  price_usd?: number;
  msg_marketing_inr?: number;
  msg_marketing_usd?: number;
  msg_utility_inr?: number;
  msg_utility_usd?: number;
  msg_authentication_inr?: number;
  msg_authentication_usd?: number;
}

/**
 * Validate a plan. `partial` (PATCH) accepts any subset; otherwise
 * (POST) a name is required and missing prices default to 0.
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
  if (b.billing_period !== undefined || !partial) {
    const period = b.billing_period ?? 'monthly';
    if (!BILLING_PERIODS.includes(period as BillingPeriod)) return fail('invalidPeriod');
    out.billing_period = period as BillingPeriod;
  }
  if (b.is_active !== undefined) {
    if (typeof b.is_active !== 'boolean') return fail('invalidBody');
    out.is_active = b.is_active;
  }
  for (const key of PLAN_PRICE_FIELDS) {
    if (b[key] === undefined && partial) continue;
    const v = b[key] === undefined ? 0 : parseMoneyInput(b[key], 2);
    if (v === null || v < 0 || v > MAX_PLAN_PRICE) return fail('invalidPrice');
    out[key] = v;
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
