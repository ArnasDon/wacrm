import { describe, expect, it } from 'vitest';

import { formatMoney, parseMoneyInput } from './money';
import {
  parseBillingSettings,
  parsePlanAssignment,
  parsePlanInput,
  parseCheckoutBody,
  parsePhoneBody,
  parsePromoInput,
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
  it('needs a period with a plan, and charges by default', () => {
    expect(parsePlanAssignment({ plan_id: PLAN, period: 'quarterly' })).toEqual({
      ok: true,
      value: { planId: PLAN, period: 'quarterly', charge: true, code: null },
    });
    expect(parsePlanAssignment({ plan_id: PLAN, period: 'yearly', charge: false, code: ' diwali50 ' })).toEqual({
      ok: true,
      value: { planId: PLAN, period: 'yearly', charge: false, code: 'DIWALI50' },
    });
    expect(parsePlanAssignment({ plan_id: PLAN })).toEqual({ ok: false, error: 'invalidPeriod' });
    expect(parsePlanAssignment({ plan_id: PLAN, period: 'weekly' })).toEqual({ ok: false, error: 'invalidPeriod' });
  });
  it('removes a plan with null, never with a code', () => {
    expect(parsePlanAssignment({ plan_id: null })).toEqual({
      ok: true,
      value: { planId: null, period: null, charge: false, code: null },
    });
    expect(parsePlanAssignment({ plan_id: null, code: 'FREE100' })).toEqual({ ok: false, error: 'invalidBody' });
  });
  it('rejects malformed ids and codes', () => {
    expect(parsePlanAssignment({ plan_id: 'x', period: 'monthly' })).toEqual({ ok: false, error: 'invalidPlan' });
    expect(parsePlanAssignment({ plan_id: PLAN, period: 'monthly', code: 'no spaces!' })).toEqual({
      ok: false,
      error: 'invalidCode',
    });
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
  it('takes a price per period; blank means not offered', () => {
    const r = parsePlanInput({ name: ' Growth ', price_1m_inr: '99', price_6m_inr: 499, price_12m_usd: '' }, false);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({
      name: 'Growth',
      price_1m_inr: 99,
      price_6m_inr: 499,
      price_12m_usd: null,
      price_3m_inr: null,
      msg_marketing_inr: 0,
    });
  });
  it('needs a name and at least one priced period when creating', () => {
    expect(parsePlanInput({ price_1m_inr: 1 }, false)).toEqual({ ok: false, error: 'invalidPlanName' });
    expect(parsePlanInput({ name: 'x' }, false)).toEqual({ ok: false, error: 'noPeriodPriced' });
    expect(parsePlanInput({ price_3m_inr: 1 }, true)).toEqual({ ok: true, value: { price_3m_inr: 1 } });
    expect(parsePlanInput({ price_3m_inr: null }, true)).toEqual({ ok: true, value: { price_3m_inr: null } });
  });
  it('rejects negative prices and empty edits', () => {
    expect(parsePlanInput({ name: 'x', price_1m_usd: -1 }, false)).toEqual({ ok: false, error: 'invalidPrice' });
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

describe('promo codes', () => {
  it('validates a new code: one payment, for sign-ups, renewals or both', () => {
    expect(parsePromoInput({ code: 'free100', percent_off: 100, applies_to: 'new' }, false)).toEqual({
      ok: true,
      value: { code: 'FREE100', percent_off: 100, applies_to: 'new' },
    });
    expect(parsePromoInput({ code: 'DIWALI50', percent_off: 50 }, false)).toMatchObject({
      ok: true,
      value: { applies_to: 'both' },
    });
    expect(parsePromoInput({ code: 'X', percent_off: 20 }, false)).toEqual({ ok: false, error: 'invalidCode' });
    expect(parsePromoInput({ code: 'ABC', percent_off: 0 }, false)).toEqual({ ok: false, error: 'invalidPercent' });
    expect(parsePromoInput({ code: 'ABC', percent_off: 20.5 }, false)).toEqual({ ok: false, error: 'invalidPercent' });
    expect(parsePromoInput({ code: 'ABC', percent_off: 20, applies_to: 'all' }, false)).toEqual({
      ok: false,
      error: 'invalidAppliesTo',
    });
  });

  it('allows editing who may use it and the limits, never the discount', () => {
    expect(parsePromoInput({ percent_off: 90 }, true)).toEqual({ ok: false, error: 'promoImmutable' });
    expect(parsePromoInput({ applies_to: 'renewal', is_active: false }, true)).toEqual({
      ok: true,
      value: { applies_to: 'renewal', is_active: false },
    });
    expect(parsePromoInput({ plan_ids: [] }, true)).toEqual({ ok: true, value: { plan_ids: null } });
    expect(parsePromoInput({ plan_ids: ['nope'] }, true)).toEqual({ ok: false, error: 'invalidPlan' });
    expect(parsePromoInput({ expires_at: 'tomorrow' }, true)).toEqual({ ok: false, error: 'invalidExpiry' });
    expect(parsePromoInput({ max_redemptions: 0 }, true)).toEqual({ ok: false, error: 'invalidMaxRedemptions' });
  });
});

describe('parseCheckoutBody', () => {
  it('takes a plan, a period, an optional code and phone', () => {
    expect(parseCheckoutBody({ plan_id: PLAN, period: 'monthly', code: 'half', phone: '+91 98765 43210' })).toEqual({
      ok: true,
      value: { planId: PLAN, period: 'monthly', code: 'HALF', phone: '919876543210' },
    });
    expect(parseCheckoutBody({ plan_id: PLAN, period: 'yearly' })).toEqual({
      ok: true,
      value: { planId: PLAN, period: 'yearly', code: null, phone: null },
    });
  });
  it('rejects bad input', () => {
    expect(parseCheckoutBody({ plan_id: 'x', period: 'monthly' })).toEqual({ ok: false, error: 'invalidPlan' });
    expect(parseCheckoutBody({ plan_id: PLAN, period: 'weekly' })).toEqual({ ok: false, error: 'invalidPeriod' });
    // A national-format number is ambiguous: the + and country code are required.
    expect(parseCheckoutBody({ plan_id: PLAN, period: 'monthly', phone: '9876543210' })).toEqual({
      ok: false,
      error: 'invalidPhone',
    });
    expect(parsePhoneBody({ phone: '+919876543210' })).toEqual({ ok: true, value: '919876543210' });
    expect(parsePhoneBody({})).toEqual({ ok: false, error: 'invalidPhone' });
  });
});
