import { describe, expect, it } from 'vitest';

import {
  GRACE_DAYS,
  GRACE_EXTRA_DAYS,
  RENEW_WINDOW_DAYS,
  offeredPeriods,
  periodPrice,
  renewalState,
  walletCoversRenewal,
} from './cycle';

const plan = {
  price_1m_inr: 99,
  price_1m_usd: 2,
  price_3m_inr: 279,
  price_3m_usd: null,
  price_6m_inr: 549,
  price_6m_usd: null,
  price_12m_inr: null,
  price_12m_usd: 20,
};

describe('the rules', () => {
  it('matches the agreed windows and grace periods', () => {
    expect(RENEW_WINDOW_DAYS).toEqual({ monthly: 5, quarterly: 10, half_yearly: 15, yearly: 30 });
    expect(GRACE_DAYS).toEqual({ monthly: 2, quarterly: 3, half_yearly: 7, yearly: 10 });
    expect(GRACE_EXTRA_DAYS).toEqual({ monthly: 1, quarterly: 2, half_yearly: 3, yearly: 5 });
  });
});

describe('prices', () => {
  it('reads the price for a period and currency; null = not offered', () => {
    expect(periodPrice(plan, 'quarterly', 'INR')).toBe(279);
    expect(periodPrice(plan, 'quarterly', 'USD')).toBeNull();
    expect(offeredPeriods(plan, 'INR')).toEqual(['monthly', 'quarterly', 'half_yearly']);
    expect(offeredPeriods(plan, 'USD')).toEqual(['monthly', 'yearly']);
  });
  it('tells when the wallet pays the renewal', () => {
    expect(walletCoversRenewal(100, plan, 'monthly', 'INR')).toBe(true);
    expect(walletCoversRenewal(98, plan, 'monthly', 'INR')).toBe(false);
    expect(walletCoversRenewal(1000, plan, 'yearly', 'INR')).toBe(false);
  });
});

describe('renewalState', () => {
  const end = '2026-12-31T00:00:00Z';
  it('opens the window 5 days before a monthly plan ends', () => {
    expect(renewalState('active', end, 'monthly', new Date('2026-12-25T00:00:00Z'))).toMatchObject({
      canRenew: false,
      inWindow: false,
    });
    expect(renewalState('active', end, 'monthly', new Date('2026-12-25T00:00:00Z')).opensAt?.toISOString()).toBe(
      '2026-12-26T00:00:00.000Z',
    );
    expect(renewalState('active', end, 'monthly', new Date('2026-12-27T00:00:00Z'))).toEqual({
      canRenew: true,
      opensAt: null,
      inWindow: true,
    });
  });
  it('opens 30 days before a yearly plan ends', () => {
    expect(renewalState('active', end, 'yearly', new Date('2026-12-02T00:00:00Z')).canRenew).toBe(true);
    expect(renewalState('active', end, 'yearly', new Date('2026-11-30T00:00:00Z')).canRenew).toBe(false);
  });
  it('always allows paying in grace or after expiry, never without a plan', () => {
    expect(renewalState('grace', end, 'monthly').canRenew).toBe(true);
    expect(renewalState('expired', end, 'monthly').canRenew).toBe(true);
    expect(renewalState('none', null, null).canRenew).toBe(false);
  });
});
