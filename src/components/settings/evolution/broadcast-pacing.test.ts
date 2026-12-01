import { describe, expect, it } from 'vitest';
import { isValidPacing } from './broadcast-pacing';

describe('isValidPacing', () => {
  it('matches the database check', () => {
    expect(isValidPacing({ min: 8, max: 20, daily: 200 })).toBe(true);
    expect(isValidPacing({ min: 2, max: 20, daily: 200 })).toBe(false);
    expect(isValidPacing({ min: 30, max: 20, daily: 200 })).toBe(false);
    expect(isValidPacing({ min: 8, max: 601, daily: 200 })).toBe(false);
    expect(isValidPacing({ min: 8, max: 20, daily: 0 })).toBe(false);
    expect(isValidPacing({ min: 8.5, max: 20, daily: 200 })).toBe(false);
  });
});
