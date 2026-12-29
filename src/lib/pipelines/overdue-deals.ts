import { format } from 'date-fns';
import type { Deal } from '@/types';

export function getOverdueDeals<
  T extends Pick<Deal, 'expected_close_date' | 'status'>,
>(deals: readonly T[], now = new Date()): T[] {
  // PostgreSQL DATE values are calendar dates. Compare them to the viewer's
  // local day without interpreting the saved date as a UTC timestamp.
  const today = format(now, 'yyyy-MM-dd');
  return deals.filter(
    (deal) =>
      (deal.status ?? 'open') === 'open' &&
      Boolean(deal.expected_close_date && deal.expected_close_date < today)
  );
}
