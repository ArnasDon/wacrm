import { formatCurrency } from '@/lib/currency';
import type { Deal } from '@/types';

// No exchange rate is stored. Keep each currency in its own group.
export function formatDealAmounts(
  deals: Deal[],
  fallback: string,
  mode: 'total' | 'average' = 'total',
  weight: (deal: Deal) => number = () => 1
): string {
  const groups = new Map<string, { sum: number; count: number }>();
  for (const deal of deals) {
    const code = deal.currency?.trim().toUpperCase() || fallback;
    const group = groups.get(code) ?? { sum: 0, count: 0 };
    group.sum += Number(deal.value || 0) * weight(deal);
    group.count++;
    groups.set(code, group);
  }
  if (!groups.size) return formatCurrency(0, fallback);
  return Array.from(groups, ([code, { sum, count }]) =>
    formatCurrency(mode === 'average' ? sum / count : sum, code)
  ).join(' / ');
}
