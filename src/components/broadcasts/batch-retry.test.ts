import { describe, expect, it } from 'vitest';

import { batchRetryDelayMs } from './batch-retry';

describe('batchRetryDelayMs', () => {
  it('waits out a 429 for the advertised Retry-After, within a bound', () => {
    expect(batchRetryDelayMs(429, '12')).toBe(12_000);
    expect(batchRetryDelayMs(429, '86400')).toBe(120_000);
  });

  it.each([null, 'soon', '0', '-3'])('falls back to a fixed wait for Retry-After %s', (header) => {
    expect(batchRetryDelayMs(429, header)).toBe(5_000);
  });

  it('replays what was rejected before reaching Meta', () => {
    expect(batchRetryDelayMs(401, null)).toBeGreaterThan(0);
    expect(batchRetryDelayMs(403, null)).toBeGreaterThan(0);
    expect(batchRetryDelayMs(503, null, true)).toBeGreaterThan(0);
  });

  it.each([400, 404, 422, 500, 502, 503, 504])('does not replay an unmarked %i', (status) => {
    expect(batchRetryDelayMs(status, '1')).toBeNull();
  });
});
