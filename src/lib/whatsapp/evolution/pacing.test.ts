import { describe, expect, it } from 'vitest';
import { DEFAULT_PACING, estimateQueueMinutes, nextDelayMs, pacingFromConfig } from './pacing';

describe('broadcast pacing', () => {
  it('uses safe defaults when the account has no settings', () => {
    expect(pacingFromConfig(null)).toEqual(DEFAULT_PACING);
  });

  it('never lets the max pause go below the min', () => {
    expect(
      pacingFromConfig({ aglabs_broadcast_min_delay_s: 30, aglabs_broadcast_max_delay_s: 10 })
    ).toMatchObject({ minDelayS: 30, maxDelayS: 30 });
  });

  it('picks a pause between min and max', () => {
    const p = { minDelayS: 8, maxDelayS: 20, dailyLimit: 200 };
    expect(nextDelayMs(p, () => 0)).toBe(8000);
    expect(nextDelayMs(p, () => 1)).toBe(20000);
    expect(nextDelayMs(p, () => 0.5)).toBe(14000);
  });

  it('estimates the queue time from the average pause', () => {
    expect(estimateQueueMinutes(1)).toBe(0);
    expect(estimateQueueMinutes(500)).toBe(117);
  });
});
