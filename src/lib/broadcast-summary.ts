import type { Broadcast, BroadcastStatus } from '@/types';

/** Whole-number percent; 0 when there is nothing to divide by. */
export function percentOf(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

export interface BroadcastTotals {
  recipients: number;
  delivered: number;
  read: number;
  replied: number;
  failed: number;
  byStatus: Partial<Record<BroadcastStatus, number>>;
}

/** Totals across campaigns for the stat strip and status tabs. Drafts carry no sends. */
export function summarizeBroadcasts(list: Broadcast[]): BroadcastTotals {
  const out: BroadcastTotals = { recipients: 0, delivered: 0, read: 0, replied: 0, failed: 0, byStatus: {} };
  for (const b of list) {
    out.byStatus[b.status] = (out.byStatus[b.status] ?? 0) + 1;
    if (b.status === 'draft') continue;
    out.recipients += b.total_recipients;
    out.delivered += b.delivered_count;
    out.read += b.read_count;
    out.replied += b.replied_count;
    out.failed += b.failed_count;
  }
  return out;
}
