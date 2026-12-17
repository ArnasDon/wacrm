import { currencyCode, totalsByCurrency, type Money } from "@/lib/currency";
import type { Deal, PipelineStage } from "@/types";

/**
 * One group of deals of `pipeline_summary` (migration 084): same stage,
 * person, state and currency. Every figure of the screen comes from these,
 * never from the cards, which load a page at a time.
 */
export interface DealGroup {
  stage_id: string;
  assigned_to: string | null;
  status: string;
  currency: string;
  deals: number;
  value: number;
  /** Won or lost since the first day of the month, on the account's calendar. */
  closed_this_month: number;
}

/**
 * Weighted pipeline value: value × per-stage probability.
 * First stage ≈ 10%, stages interpolate up to 90% before the final stage,
 * final stage (Won) = 100%. Lost deals excluded.
 */
export function computeStageProbability(
  stage: PipelineStage,
  sortedStages: PipelineStage[],
): number {
  const n = sortedStages.length;
  if (n <= 1) return 1;
  const index = sortedStages.findIndex((s) => s.id === stage.id);
  if (index < 0) return 0;
  if (index === n - 1) return 1;
  const slots = n - 1;
  if (slots <= 1) return 0.1;
  const t = index / (slots - 1);
  return 0.1 + t * (0.9 - 0.1);
}

export const countDeals = (groups: readonly DealGroup[]) =>
  groups.reduce((sum, group) => sum + group.deals, 0);

export interface PipelineStats {
  /** Won deals included, lost ones not. */
  totalCount: number;
  openCount: number;
  totals: Money[];
  averages: Money[];
  /** Only what is still undecided. */
  weighted: Money[];
  wonThisMonth: number;
  lostThisMonth: number;
}

/** Amounts come out one per currency, the account's first. */
export function pipelineStats(
  groups: readonly DealGroup[],
  stages: PipelineStage[],
  accountCurrency: string,
): PipelineStats {
  const sorted = [...stages].sort((a, b) => a.position - b.position);
  const probability = new Map(sorted.map((s) => [s.id, computeStageProbability(s, sorted)]));
  const active = groups.filter((g) => g.status !== "lost");
  const open = active.filter((g) => g.status !== "won");
  const totals = totalsByCurrency(active, accountCurrency);
  const closed = (status: string) =>
    groups.filter((g) => g.status === status).reduce((sum, g) => sum + g.closed_this_month, 0);
  return {
    totalCount: countDeals(active),
    openCount: countDeals(open),
    totals,
    averages: totals.map(({ currency, value }) => ({
      currency,
      value: value / countDeals(active.filter((g) => currencyCode(g.currency) === currency)),
    })),
    weighted: totalsByCurrency(
      open.map((g) => ({ currency: g.currency, value: g.value * (probability.get(g.stage_id) ?? 0) })),
      accountCurrency,
    ),
    wonThisMonth: closed("won"),
    lostThisMonth: closed("lost"),
  };
}

export interface VendorStat {
  /** profiles.id, or null for the deals nobody has. */
  id: string | null;
  /** Same "active" definition as the headline value: lost deals are out. */
  dealCount: number;
  totals: Money[];
  wonCount: number;
  /** won / (won + lost). Null when nothing has been decided yet, so
   *  the table can show "n/a" instead of a misleading 0%. */
  conversionRate: number | null;
}

/** Most value in the account's currency first; the unassigned always last. */
export function vendorStats(groups: readonly DealGroup[], accountCurrency: string): VendorStat[] {
  const byVendor = new Map<string | null, DealGroup[]>();
  for (const group of groups) {
    const mine = byVendor.get(group.assigned_to);
    if (mine) mine.push(group);
    else byVendor.set(group.assigned_to, [group]);
  }
  const main = currencyCode(accountCurrency);
  const amount = (stat: VendorStat) => stat.totals.find((t) => t.currency === main)?.value ?? 0;
  return [...byVendor]
    .map(([id, mine]) => {
      const active = mine.filter((g) => g.status !== "lost");
      const won = countDeals(mine.filter((g) => g.status === "won"));
      const decided = won + countDeals(mine.filter((g) => g.status === "lost"));
      return {
        id,
        dealCount: countDeals(active),
        totals: totalsByCurrency(active, accountCurrency),
        wonCount: won,
        conversionRate: decided > 0 ? won / decided : null,
      };
    })
    .sort((a, b) => Number(a.id === null) - Number(b.id === null) || amount(b) - amount(a) || b.dealCount - a.dealCount);
}

/** The figures as they will be once a card lands in another column. */
export function moveInSummary(groups: readonly DealGroup[], deal: Deal, stageId: string): DealGroup[] {
  const value = Number(deal.value) || 0;
  const key = {
    assigned_to: deal.assigned_to ?? null,
    status: deal.status ?? "open",
    currency: currencyCode(deal.currency),
  };
  const is = (group: DealGroup, stage: string) =>
    group.stage_id === stage && group.assigned_to === key.assigned_to && group.status === key.status && group.currency === key.currency;
  if (!groups.some((group) => is(group, deal.stage_id))) return [...groups];
  const next = groups.some((group) => is(group, stageId))
    ? groups
    : [...groups, { ...key, stage_id: stageId, deals: 0, value: 0, closed_this_month: 0 }];
  return next.map((group) =>
    is(group, deal.stage_id) ? { ...group, deals: group.deals - 1, value: group.value - value }
      : is(group, stageId) ? { ...group, deals: group.deals + 1, value: group.value + value }
        : group,
  );
}
