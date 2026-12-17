"use client";

import { useMemo } from "react";
import type { PipelineStage } from "@/types";
import {
  DollarSign,
  TrendingUp,
  Target,
  BarChart3,
  Trophy,
  XCircle,
  Info,
} from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useAuth } from "@/hooks/use-auth";
import { formatTotals } from "@/lib/currency";
import { pipelineStats, vendorStats, type DealGroup } from "./summary";
import { useTranslations } from "next-intl";

interface PipelineAnalyticsProps {
  stages: PipelineStage[];
  /** For the metric cards — respects the board's own vendor filter/"mine"
   *  toggle, so the headline numbers match the board underneath them. */
  groups: DealGroup[];
  /** The whole pipeline, filter-independent — the per-vendor breakdown
   *  below always compares the whole team, otherwise filtering to "mine"
   *  would hide the very comparison it's for. */
  teamGroups: DealGroup[];
  /** Who each `profiles.id` is. */
  names: ReadonlyMap<string, string>;
}

export function PipelineAnalytics({ stages, groups, teamGroups, names }: PipelineAnalyticsProps) {
  const t = useTranslations("Pipelines.analytics");
  const { defaultCurrency } = useAuth();
  const stats = useMemo(
    () => pipelineStats(groups, stages, defaultCurrency),
    [groups, stages, defaultCurrency],
  );
  const byVendor = useMemo(
    () => vendorStats(teamGroups, defaultCurrency),
    [teamGroups, defaultCurrency],
  );

  return (
    <TooltipProvider>
      <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-card/60 p-4 sm:grid-cols-3 xl:grid-cols-6">
        <Metric
          icon={<BarChart3 className="h-4 w-4 text-muted-foreground" />}
          label={t("totalDeals")}
          value={String(stats.totalCount)}
          tooltip={t("totalDealsTooltip")}
          t={t}
        />
        <Metric
          icon={<DollarSign className="h-4 w-4 text-primary" />}
          label={t("pipelineValue")}
          value={formatTotals(stats.totals, defaultCurrency)}
          tooltip={t("pipelineValueTooltip")}
          t={t}
        />
        <Metric
          icon={<Target className="h-4 w-4 text-info" />}
          label={t("avgDealSize")}
          value={formatTotals(stats.averages, defaultCurrency)}
          tooltip={t("avgDealSizeTooltip")}
          t={t}
        />
        <Metric
          icon={<TrendingUp className="h-4 w-4 text-purple-700 dark:text-purple-300" />}
          label={t("weightedValue")}
          value={formatTotals(stats.weighted, defaultCurrency)}
          tooltip={t("weightedValueTooltip")}
          t={t}
        />
        <Metric
          icon={<Trophy className="h-4 w-4 text-primary" />}
          label={t("wonThisMonth")}
          value={String(stats.wonThisMonth)}
          tooltip={t("wonThisMonthTooltip")}
          t={t}
        />
        <Metric
          icon={<XCircle className="h-4 w-4 text-destructive" />}
          label={t("lostThisMonth")}
          value={String(stats.lostThisMonth)}
          tooltip={t("lostThisMonthTooltip")}
          t={t}
        />
      </div>

      {byVendor.length > 0 && (
        <div className="mt-3 overflow-x-auto rounded-xl border border-border bg-card/60 p-4">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t("byVendor")}
          </h3>
          <table className="w-full min-w-[480px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="pb-2 font-medium">{t("vendor")}</th>
                <th className="pb-2 font-medium text-right">{t("vendorDeals")}</th>
                <th className="pb-2 font-medium text-right">{t("vendorValue")}</th>
                <th className="pb-2 font-medium text-right">{t("vendorWon")}</th>
                <th className="pb-2 font-medium text-right">{t("vendorConversion")}</th>
              </tr>
            </thead>
            <tbody>
              {byVendor.map((v) => (
                <tr key={v.id ?? "unassigned"} className="border-b border-border/50 last:border-0">
                  <td className="py-2 text-foreground">
                    {v.id === null ? t("unassigned") : names.get(v.id) ?? ""}
                  </td>
                  <td className="py-2 text-right tabular-nums text-foreground">{v.dealCount}</td>
                  <td className="py-2 text-right tabular-nums text-foreground">
                    {formatTotals(v.totals, defaultCurrency)}
                  </td>
                  <td className="py-2 text-right tabular-nums text-foreground">{v.wonCount}</td>
                  <td className="py-2 text-right tabular-nums text-muted-foreground">
                    {v.conversionRate === null
                      ? t("notAvailable")
                      : `${Math.round(v.conversionRate * 100)}%`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </TooltipProvider>
  );
}

function Metric({
  icon,
  label,
  value,
  tooltip,
  t,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tooltip: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: any;
}) {
  return (
    <div className="rounded-lg bg-muted/50 p-3">
      <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        {icon}
        <span>{label}</span>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={t("howCalculated", { label })}
                className="relative ml-auto rounded-sm text-muted-foreground outline-none after:absolute after:-inset-1.5 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring"
              />
            }
          >
            <Info className="h-3 w-3" />
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-xs text-left">
            {tooltip}
          </TooltipContent>
        </Tooltip>
      </div>
      <p className="mt-1 text-base font-semibold text-foreground">{value}</p>
    </div>
  );
}
