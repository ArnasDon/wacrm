import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TIME_ZONE, dayKey, fromWallTime, isTimeZone, setTimeZone, timeZone } from './time-zone';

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

describe('each account has its own (D-3)', () => {
  afterEach(() => {
    setTimeZone(null);
    vi.unstubAllGlobals();
  });
  const instant = new Date('2026-12-16T01:30:00Z');

  it('the day and the hours are those of the account on screen', () => {
    vi.stubGlobal('window', {});
    expect(dayKey(instant)).toBe('2026-12-15');
    setTimeZone('Europe/Madrid');
    expect(dayKey(instant)).toBe('2026-12-16');
    expect(fromWallTime('2026-07-01T09:00').toISOString()).toBe('2026-07-01T07:00:00.000Z');
    setTimeZone('Marte/Olimpo');
    expect(timeZone()).toBe(DEFAULT_TIME_ZONE);
  });

  it('the server, shared by every account, never keeps one of them', () => {
    setTimeZone('Europe/Madrid');
    expect(timeZone()).toBe(DEFAULT_TIME_ZONE);
    expect(dayKey(instant, 'Europe/Madrid')).toBe('2026-12-16');
  });

  it('recognises what can be used as a zone', () => {
    expect(['America/Bogota', 'UTC', 'Lima', '', null, 5].map(isTimeZone)).toEqual([true, true, false, false, false, false]);
  });
});

// Without `timeZone`, next-intl uses the server's clock on both sides.
it('reaches every date of the app', async () => {
  const { default: config } = await import('@/i18n/request');
  expect(await config({ requestLocale: Promise.resolve(undefined) })).toMatchObject({ timeZone: DEFAULT_TIME_ZONE });
});
