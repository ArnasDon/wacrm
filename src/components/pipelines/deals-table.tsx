"use client";

import { useLocale, useTranslations } from "next-intl";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SelectCells, SelectHead, SelectionBar, useRowSelection } from "@/components/page/table-bits";
import { SHEET } from "@/components/ef";
import { fallbackTint } from "@/lib/avatar-tint";
import { formatCurrency } from "@/lib/currency";
import type { Deal, PipelineStage } from "@/types";

/** Table view of a pipeline: same deals as the board, sortable by eye. */
export function DealsTable({
  stages,
  deals,
  onEditDeal,
}: {
  stages: PipelineStage[];
  deals: Deal[];
  onEditDeal: (deal: Deal) => void;
}) {
  const t = useTranslations("Pipelines.table");
  const tCard = useTranslations("Pipelines.card");
  const locale = useLocale();
  const stageById = new Map(stages.map((s) => [s.id, s]));
  const order = new Map(stages.map((s) => [s.id, s.position]));
  const rows = [...deals].sort(
    (a, b) => (order.get(a.stage_id) ?? 0) - (order.get(b.stage_id) ?? 0) || Number(b.value || 0) - Number(a.value || 0),
  );
  const sel = useRowSelection(rows.map((d) => d.id));

  return (
    <div className="overflow-hidden rounded-lg bg-card ring-1 ring-line">
      <div className="overflow-x-auto">
        <Table className={SHEET.table}>
          <TableHeader>
            <TableRow className={SHEET.headRow}>
              <SelectHead sel={sel} disabled={rows.length === 0} />
              <TableHead className="text-muted-foreground">{t("deal")}</TableHead>
              <TableHead className="text-muted-foreground">{t("stage")}</TableHead>
              <TableHead className="text-right text-muted-foreground">{t("value")}</TableHead>
              <TableHead className="hidden text-muted-foreground md:table-cell">{t("closeDate")}</TableHead>
              <TableHead className="hidden text-muted-foreground lg:table-cell">{t("owner")}</TableHead>
              <TableHead className="text-muted-foreground">{t("status")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((deal, i) => {
              const stage = stageById.get(deal.stage_id);
              const contact = deal.contact?.name || deal.contact?.phone || tCard("noContact");
              const owner = deal.assignee?.full_name;
              return (
                <TableRow
                  key={deal.id}
                  data-state={sel.selected.has(deal.id) ? "selected" : undefined}
                  className={`${SHEET.row} cursor-pointer`}
                  onClick={() => onEditDeal(deal)}
                >
                  <SelectCells sel={sel} id={deal.id} index={i} label={deal.title} />
                  <TableCell>
                    <p className="font-medium text-foreground">{deal.title}</p>
                    <p className="text-xs text-muted-foreground">{contact}</p>
                  </TableCell>
                  <TableCell>
                    {stage && (
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium text-foreground"
                        style={{ backgroundColor: `color-mix(in srgb, ${stage.color} 16%, transparent)` }}
                      >
                        <span className="size-1.5 rounded-full" style={{ backgroundColor: stage.color }} />
                        {stage.name}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatCurrency(deal.value, deal.currency)}</TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">
                    {deal.expected_close_date
                      ? new Date(deal.expected_close_date).toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" })
                      : "-"}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    {owner ? (
                      <span className="flex items-center gap-2">
                        <span className={`flex size-6 items-center justify-center rounded-full text-[10px] font-semibold ${fallbackTint(owner)}`}>
                          {owner.charAt(0).toUpperCase()}
                        </span>
                        <span className="truncate">{owner}</span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">{tCard("unassigned")}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <span
                      className={
                        deal.status === "won"
                          ? "rounded-md bg-status-good/12 px-1.5 py-0.5 text-xs font-medium text-status-good"
                          : deal.status === "lost"
                            ? "rounded-md bg-status-critical/10 px-1.5 py-0.5 text-xs font-medium text-status-critical"
                            : "rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
                      }
                    >
                      {deal.status === "won" ? tCard("won") : deal.status === "lost" ? tCard("lost") : t("open")}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {rows.length === 0 && <p className="px-4 py-12 text-center text-sm text-muted-foreground">{t("empty")}</p>}
      <SelectionBar sel={sel} />
    </div>
  );
}
