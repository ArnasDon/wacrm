import { describe, expect, it } from 'vitest';
import { countClosedSince } from './closed-deals';

const monthStart = new Date('2026-07-01T00:00:00Z');

const deal = (over: {
  status: 'open' | 'won' | 'lost';
  closed_at?: string | null;
  updated_at?: string;
  created_at?: string;
}) => ({ created_at: '2026-01-10T00:00:00Z', ...over });

describe('countClosedSince', () => {
  it('counts a deal by when it was closed, not when it was last edited', () => {
    // Won in March, moved to another stage in July: still a March win.
    const deals = [
      deal({
        status: 'won',
        closed_at: '2026-03-04T10:00:00Z',
        updated_at: '2026-07-08T09:00:00Z',
      }),
    ];
    expect(countClosedSince(deals, 'won', monthStart)).toBe(0);
  });

  it('counts a deal closed this month even if edited again later', () => {
    const deals = [
      deal({
        status: 'lost',
        closed_at: '2026-07-02T10:00:00Z',
        updated_at: '2026-07-09T09:00:00Z',
      }),
      deal({
        status: 'lost',
        closed_at: '2026-06-30T23:59:59Z',
        updated_at: '2026-07-01T00:00:01Z',
      }),
    ];
    expect(countClosedSince(deals, 'lost', monthStart)).toBe(1);
  });

  it('only counts the requested status', () => {
    const deals = [
      deal({ status: 'won', closed_at: '2026-07-03T00:00:00Z' }),
      deal({ status: 'lost', closed_at: '2026-07-03T00:00:00Z' }),
      deal({
        status: 'open',
        closed_at: null,
        updated_at: '2026-07-03T00:00:00Z',
      }),
    ];
    expect(countClosedSince(deals, 'won', monthStart)).toBe(1);
    expect(countClosedSince(deals, 'lost', monthStart)).toBe(1);
  });

  it('falls back to updated_at, then created_at, when closed_at is missing', () => {
    // Rows loaded before migration 059 ran, or selects that omit the column.
    const deals = [
      deal({ status: 'won', updated_at: '2026-07-05T00:00:00Z' }),
      deal({ status: 'won', created_at: '2026-07-06T00:00:00Z' }),
      deal({ status: 'won', updated_at: '2026-06-05T00:00:00Z' }),
    ];
    expect(countClosedSince(deals, 'won', monthStart)).toBe(2);
  });
});
