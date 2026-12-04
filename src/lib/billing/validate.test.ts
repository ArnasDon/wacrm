import { describe, expect, it } from 'vitest';

import { formatMoney, parseMoneyInput } from './money';
import {
  parseBillingSettings,
  parsePlanAssignment,
  parsePlanInput,
  parseWalletAdjustment,
} from './validate';
import { parseOverviewDays } from '@/lib/platform/query';

const PLAN = '11111111-2222-3333-4444-555555555555';

describe('parseMoneyInput', () => {
  it('accepts numbers and grouped strings, rounding to the given digits', () => {
    expect(parseMoneyInput('1,250.505')).toBe(1250.51);
    expect(parseMoneyInput(' 99 ')).toBe(99);
    expect(parseMoneyInput(0.78501, 4)).toBe(0.785);
  });
  it('rejects anything that is not a plain number', () => {
    for (const bad of ['', 'abc', '1e5', '₹100', '1.2.3', null, undefined, NaN, Infinity, {}]) {
      expect(parseMoneyInput(bad)).toBeNull();
    }
  });
});

describe('formatMoney', () => {
  it('formats in the wallet currency', () => {
    expect(formatMoney(1250.5, 'USD')).toBe('$1,250.50');
    expect(formatMoney(125000, 'INR')).toBe('₹1,25,000.00');
    expect(formatMoney('0.785', 'INR', 4)).toBe('₹0.785');
    expect(formatMoney(null, 'USD')).toBe('$0.00');
  });
});

describe('parseWalletAdjustment', () => {
  it('accepts a top-up with or without a note', () => {
    expect(parseWalletAdjustment({ kind: 'topup', amount: '500' })).toEqual({
      ok: true,
      value: { kind: 'topup', amount: 500, note: null },
    });
    expect(parseWalletAdjustment({ kind: 'topup', amount: 10, note: ' UPI ref ' })).toMatchObject({
      ok: true,
      value: { note: 'UPI ref' },
    });
  });
  it('requires a note on deductions', () => {
    expect(parseWalletAdjustment({ kind: 'deduction', amount: 5 })).toEqual({ ok: false, error: 'noteRequired' });
    expect(parseWalletAdjustment({ kind: 'deduction', amount: 5, note: 'fix' }).ok).toBe(true);
  });
  it('rejects bad kinds and amounts', () => {
    expect(parseWalletAdjustment({ kind: 'refund', amount: 5 })).toEqual({ ok: false, error: 'invalidKind' });
    for (const amount of [0, -5, 'x', 10_000_001]) {
      expect(parseWalletAdjustment({ kind: 'topup', amount })).toEqual({ ok: false, error: 'invalidAmount' });
    }
    expect(parseWalletAdjustment(null)).toEqual({ ok: false, error: 'invalidBody' });
  });
});

describe('parsePlanAssignment', () => {
  it('accepts a plan id (charging by default) or null to remove', () => {
    expect(parsePlanAssignment({ plan_id: PLAN })).toEqual({ ok: true, value: { planId: PLAN, charge: true } });
    expect(parsePlanAssignment({ plan_id: PLAN, charge: false })).toEqual({
      ok: true,
      value: { planId: PLAN, charge: false },
    });
    expect(parsePlanAssignment({ plan_id: null })).toEqual({ ok: true, value: { planId: null, charge: true } });
  });
  it('rejects malformed ids', () => {
    expect(parsePlanAssignment({ plan_id: 'abc' })).toEqual({ ok: false, error: 'invalidPlan' });
    expect(parsePlanAssignment({})).toEqual({ ok: false, error: 'invalidPlan' });
  });
});

describe('parseBillingSettings', () => {
  it('accepts currency and auto_renew', () => {
    expect(parseBillingSettings({ currency: 'USD', auto_renew: false })).toEqual({
      ok: true,
      value: { currency: 'USD', auto_renew: false },
    });
  });
  it('rejects other currencies and empty bodies', () => {
    expect(parseBillingSettings({ currency: 'EUR' })).toEqual({ ok: false, error: 'invalidCurrency' });
    expect(parseBillingSettings({})).toEqual({ ok: false, error: 'invalidBody' });
  });
});

describe('parsePlanInput', () => {
  it('creates with defaults: monthly, every price 0', () => {
    const r = parsePlanInput({ name: ' Growth ', price_inr: '999', msg_marketing_inr: '0.8' }, false);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({
      name: 'Growth',
      billing_period: 'monthly',
      price_inr: 999,
      price_usd: 0,
      msg_marketing_inr: 0.8,
      msg_utility_usd: 0,
    });
  });
  it('needs a name when creating, not when editing', () => {
    expect(parsePlanInput({ price_inr: 1 }, false)).toEqual({ ok: false, error: 'invalidPlanName' });
    expect(parsePlanInput({ price_inr: 1 }, true)).toEqual({ ok: true, value: { price_inr: 1 } });
  });
  it('rejects negative prices, bad periods and empty edits', () => {
    expect(parsePlanInput({ name: 'x', price_usd: -1 }, false)).toEqual({ ok: false, error: 'invalidPrice' });
    expect(parsePlanInput({ name: 'x', billing_period: 'weekly' }, false)).toEqual({ ok: false, error: 'invalidPeriod' });
    expect(parsePlanInput({}, true)).toEqual({ ok: false, error: 'invalidBody' });
  });
});

describe('parseOverviewDays', () => {
  it('allows 7, 30 or 90 and defaults to 30', () => {
    expect(parseOverviewDays('7')).toBe(7);
    expect(parseOverviewDays('90')).toBe(90);
    expect(parseOverviewDays('365')).toBe(30);
    expect(parseOverviewDays(null)).toBe(30);
  });
});
