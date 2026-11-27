import { describe, expect, it } from 'vitest';
import type { Broadcast } from '@/types';
import { percentOf, summarizeBroadcasts } from './broadcast-summary';

const b = (patch: Partial<Broadcast>): Broadcast =>
  ({
    id: 'x', user_id: 'u', name: 'n', template_name: 't', template_language: 'en', status: 'sent',
    total_recipients: 0, sent_count: 0, delivered_count: 0, read_count: 0, replied_count: 0, failed_count: 0,
    created_at: '2026-11-01T00:00:00Z', ...patch,
  }) as Broadcast;

describe('summarizeBroadcasts', () => {
  it('sums sends, skips drafts, counts every status', () => {
    const s = summarizeBroadcasts([
      b({ status: 'sent', total_recipients: 100, delivered_count: 90, read_count: 60, replied_count: 5, failed_count: 10 }),
      b({ status: 'sending', total_recipients: 50, delivered_count: 20 }),
      b({ status: 'draft', total_recipients: 999 }),
    ]);
    expect(s).toMatchObject({ recipients: 150, delivered: 110, read: 60, replied: 5, failed: 10 });
    expect(s.byStatus).toEqual({ sent: 1, sending: 1, draft: 1 });
  });

  it('is all zero for no campaigns', () => {
    expect(summarizeBroadcasts([])).toMatchObject({ recipients: 0, byStatus: {} });
  });
});

describe('percentOf', () => {
  it('guards zero and rounds', () => {
    expect(percentOf(1, 0)).toBe(0);
    expect(percentOf(2, 3)).toBe(67);
  });
});
