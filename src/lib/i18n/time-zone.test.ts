import { describe, expect, it, vi } from 'vitest';
import { dayKey, fromWallTime, TIME_ZONE } from './time-zone';

vi.mock('next-intl/server', () => ({ getRequestConfig: (config: unknown) => config }));

describe('the time zone of the business', () => {
  it('reads what was typed as an hour of its own clock', () => {
    expect(fromWallTime('2026-12-15T20:30').toISOString()).toBe('2026-12-16T01:30:00.000Z');
    expect(dayKey(fromWallTime('2026-12-15T20:30'))).toBe('2026-12-15');
  });

  it('an empty field is not a date', () => {
    expect(Number.isNaN(fromWallTime('').getTime())).toBe(true);
  });
});

// Without `timeZone`, next-intl uses the server's clock on both sides.
it('reaches every date of the app', async () => {
  const { default: config } = await import('@/i18n/request');
  expect(await config({ requestLocale: Promise.resolve(undefined) })).toMatchObject({ timeZone: TIME_ZONE });
});
