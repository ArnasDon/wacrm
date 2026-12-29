import type { DealStatus } from '@/types';

interface ClosableDeal {
  status?: DealStatus;
  closed_at?: string | null;
  updated_at?: string;
  created_at: string;
}

/**
 * Count deals with `status` that were closed on or after `since`.
 *
 * Uses `closed_at`, which the `deals_stamp_closed_at` trigger
 * (migration 059) sets when a deal becomes won or lost and keeps
 * unchanged on later edits. `updated_at` moves on every edit, including
 * a drag to another stage, so it would count an old win again. It is
 * only a fallback for rows without `closed_at`; the dashboard RPC
 * reads `closed_at` the same way.
 */
export function countClosedSince(
  deals: ClosableDeal[],
  status: 'won' | 'lost',
  since: Date
): number {
  return deals.filter((d) => {
    if (d.status !== status) return false;
    const ts = d.closed_at ?? d.updated_at ?? d.created_at;
    return ts ? new Date(ts) >= since : false;
  }).length;
}
