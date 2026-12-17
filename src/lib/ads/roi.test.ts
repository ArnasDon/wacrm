import { describe, expect, it } from 'vitest';
import { computeRoi, roiIsComparable } from './roi';

describe('computeRoi', () => {
  it('computes ROI as a fraction of spend', () => {
    // Spent 100, made back 150 -> 50% return.
    const out = computeRoi({ spend: 100, revenue: 150 });
    expect(out.roi).toBeCloseTo(0.5);
    expect(out.roas).toBeCloseTo(1.5);
  });

  it('returns a negative ROI when revenue is below spend', () => {
    const out = computeRoi({ spend: 200, revenue: 50 });
    expect(out.roi).toBeCloseTo(-0.75);
    expect(out.roas).toBeCloseTo(0.25);
  });

  it('returns null for both when spend is 0, even with real revenue', () => {
    // A campaign with revenue but no recorded spend (nothing synced
    // yet) should read as "not enough data", not an infinite return.
    const out = computeRoi({ spend: 0, revenue: 500 });
    expect(out.roi).toBeNull();
    expect(out.roas).toBeNull();
  });

  it('returns null for a negative spend', () => {
    const out = computeRoi({ spend: -10, revenue: 50 });
    expect(out.roi).toBeNull();
    expect(out.roas).toBeNull();
  });

  it('returns null for non-finite inputs', () => {
    expect(computeRoi({ spend: Number.NaN, revenue: 50 }).roi).toBeNull();
    expect(computeRoi({ spend: 100, revenue: Number.NaN }).roi).toBeNull();
    expect(computeRoi({ spend: Infinity, revenue: 50 }).roi).toBeNull();
  });

  it('returns 0 ROI and ROAS when revenue is exactly 0', () => {
    const out = computeRoi({ spend: 100, revenue: 0 });
    expect(out.roi).toBe(-1);
    expect(out.roas).toBe(0);
  });
});

describe('roiIsComparable', () => {
  const pen = { currency: 'PEN', value: 10 };
  const usd = { currency: 'USD', value: 10 };

  it('is comparable when spend and sales share one currency, whichever it is', () => {
    expect(roiIsComparable([usd], [{ currency: 'usd', value: 5 }])).toBe(true);
    expect(roiIsComparable([usd], [])).toBe(true);
    expect(roiIsComparable([], [])).toBe(true);
  });

  it('is not comparable across different currencies (COV-010: no FX conversion)', () => {
    expect(roiIsComparable([usd], [{ currency: 'COP', value: 400_000 }])).toBe(false);
    expect(roiIsComparable([pen, usd], [pen])).toBe(false);
    expect(roiIsComparable([pen], [pen, usd])).toBe(false);
  });
});
