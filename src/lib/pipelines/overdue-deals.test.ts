import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Deal } from '@/types';
import { getOverdueDeals } from './overdue-deals';

describe('getOverdueDeals', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('selects open deals with a past close date and retains the board order', () => {
    const now = new Date(2027, 0, 2, 12);
    const cases: Array<Pick<Deal, 'id' | 'expected_close_date' | 'status'>> = [
      { id: 'due today', status: 'open', expected_close_date: '2027-01-02' },
      { id: 'past', status: 'open', expected_close_date: '2027-01-01' },
      { id: 'won', status: 'won', expected_close_date: '2026-12-31' },
      { id: 'undated', status: 'open' },
      { id: 'lost', status: 'lost', expected_close_date: '2026-12-31' },
      { id: 'future', status: 'open', expected_close_date: '2027-01-03' },
      { id: 'legacy open', expected_close_date: '2026-12-30' },
    ];
    expect(getOverdueDeals(cases, now).map((deal) => deal.id)).toEqual([
      'past',
      'legacy open',
    ]);
  });

  it.each([
    ['America/Los_Angeles', 1, false],
    ['Pacific/Auckland', 2, true],
  ])('compares close dates to the local day in %s', (zone, day, overdue) => {
    vi.stubEnv('TZ', zone);
    const now = new Date('2027-01-02T02:00:00Z');
    const deal = {
      status: 'open',
      expected_close_date: '2027-01-01',
    } as const;

    expect(now.getDate()).toBe(day);
    expect(getOverdueDeals([deal], now)).toEqual(overdue ? [deal] : []);
  });
});
