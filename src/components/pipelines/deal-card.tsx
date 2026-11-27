"use client";

import { fallbackTint } from "@/lib/avatar-tint";
import type { Deal, PipelineStage } from "@/types";
import { CalendarIcon as Calendar, CheckIcon as Check, XIcon as X } from "@phosphor-icons/react";
import { formatCurrency } from "@/lib/currency";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";

interface DealCardProps {
  deal: Deal;
  stage: PipelineStage | null;
  onEdit: (deal: Deal) => void;
  isOverlay?: boolean;
}

function formatDate(dateStr: string, locale: string) {
  return new Date(dateStr).toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function initials(name?: string, fallback?: string) {
  const source = (name || fallback || "?").trim();
  if (!source) return "?";
  return source.charAt(0).toUpperCase();
}

export function DealCard({ deal, onEdit, isOverlay }: DealCardProps) {
  const t = useTranslations("Pipelines.card");
  const locale = useLocale();
  const contactLabel = deal.contact?.name || deal.contact?.phone || t("noContact");
  const assigneeLabel = deal.assignee?.full_name || null;

  // Captured once per mount; render stays pure.
  const [now] = useState(() => Date.now());
  const due = deal.expected_close_date ? new Date(deal.expected_close_date) : null;
  const overdue = !!due && deal.status !== "won" && deal.status !== "lost" && due.getTime() < now;

  return (
    <button
      type="button"
      onClick={(e) => {
        if (isOverlay) return;
        e.stopPropagation();
        onEdit(deal);
      }}
      className={`group relative w-full cursor-pointer rounded-lg bg-card p-3 text-left ring-1 ring-foreground/10 transition-shadow ${
        isOverlay ? "shadow-lg" : "hover:shadow-md"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        {due ? (
          <span
            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] ${
              overdue ? "bg-status-critical/10 text-status-critical" : "bg-muted text-muted-foreground"
            }`}
          >
            <Calendar className="size-3" />
            {t("due", { date: formatDate(deal.expected_close_date!, locale) })}
          </span>
        ) : (
          <span />
        )}
        {deal.status === "won" && (
          <span className="inline-flex items-center gap-1 rounded-md bg-status-good/12 px-1.5 py-0.5 text-[11px] font-medium text-status-good">
            <Check className="size-3" />
            {t("won")}
          </span>
        )}
        {deal.status === "lost" && (
          <span className="inline-flex items-center gap-1 rounded-md bg-status-critical/10 px-1.5 py-0.5 text-[11px] font-medium text-status-critical">
            <X className="size-3" />
            {t("lost")}
          </span>
        )}
      </div>

      <h4 className="mt-2 text-sm font-medium leading-snug break-words text-foreground">{deal.title}</h4>
      <div className="mt-1 flex items-center gap-1.5">
        <span className={`flex size-4 items-center justify-center rounded-full text-[9px] font-semibold ${fallbackTint(deal.contact?.name || deal.contact?.phone)}`}>
          {initials(deal.contact?.name, deal.contact?.phone)}
        </span>
        <span className="truncate text-xs text-muted-foreground">{contactLabel}</span>
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-border pt-2.5">
        <span className="text-sm font-semibold text-foreground tabular-nums">{formatCurrency(deal.value, deal.currency)}</span>
        {assigneeLabel ? (
          <span title={assigneeLabel} className={`flex size-6 items-center justify-center rounded-full text-[10px] font-semibold ${fallbackTint(assigneeLabel)}`}>
            {initials(assigneeLabel)}
          </span>
        ) : (
          <span className="text-[11px] text-muted-foreground">{t("unassigned")}</span>
        )}
      </div>
    </button>
  );
}
