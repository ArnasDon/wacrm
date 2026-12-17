import { describe, expect, it } from 'vitest';
import { costPerUnit } from './metrics';

describe('costPerUnit', () => {
  it('divides spend by count', () => {
    expect(costPerUnit(100, 4)).toBe(25);
  });

  it('returns null instead of Infinity when count is 0', () => {
    // A campaign with real spend and zero leads is exactly the case
    // worth flagging as "n/d", not hiding behind Infinity or 0.
    expect(costPerUnit(100, 0)).toBeNull();
  });

  it('returns null for a negative count', () => {
    expect(costPerUnit(100, -1)).toBeNull();
  });

  it('returns null for non-finite inputs', () => {
    expect(costPerUnit(Number.NaN, 4)).toBeNull();
    expect(costPerUnit(100, Number.NaN)).toBeNull();
    expect(costPerUnit(Infinity, 4)).toBeNull();
  });

  it('returns 0 when spend is 0 and there were leads', () => {
    expect(costPerUnit(0, 5)).toBe(0);
  });
});
