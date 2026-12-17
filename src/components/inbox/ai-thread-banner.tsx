"use client";

import { useState, useEffect, useCallback } from "react";
import { Sparkles, Hand, Undo2, Loader2, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { ProposeLearning } from "@/components/settings/ai-learning";
import { useWorkspacePermissions } from "@/hooks/use-workspace-permissions";
import { useAiStatus } from "@/hooks/use-ai-status";
import { statusErrorKey } from "@/lib/i18n/errors";
import { dayKey } from "@/lib/i18n/time-zone";
import { handoffLabels } from "@/lib/ai/commercial-policy";
import type { AiStatus } from "@/lib/ai/status";

interface AiThreadBannerProps {
  conversationId: string;
  /** `conversations.ai_autoreply_disabled` — bot paused on this thread. */
  disabled: boolean;
  /** `conversations.ai_handoff_summary` — note the bot left on handoff. */
  handoffSummary?: string | null;
  /** Current assignee; when a human owns the thread the bot won't run,
   *  so the "AI active" banner is suppressed. */
  assignedAgentId?: string | null;
  /** The acting agent — "Take over" assigns the thread to them. */
  currentUserId?: string | null;
  /** Called after a successful toggle so the parent can patch its local
   *  conversation state (the realtime UPDATE also arrives, but this keeps
   *  the banner instant). */
  onChange?: (patch: {
    ai_autoreply_disabled: boolean;
    assigned_agent_id?: string | null;
  }) => void;
}

/**
 * Inbox banner that surfaces + controls the AI auto-reply bot per
 * conversation:
 *   - bot active here → "AI is replying automatically" + [Take over]
 *   - bot paused here → why, until when, the handoff note + [Resume AI]
 *   - bot silenced in every chat by an automation → which one
 * Renders nothing when the account has no auto-reply configured, when a human
 * already owns the thread (nothing to do), or while the state is unknown: the
 * banner only says what the server confirmed.
 */
export function AiThreadBanner({
  conversationId,
  disabled,
  handoffSummary,
  assignedAgentId,
  currentUserId,
  onChange,
}: AiThreadBannerProps) {
  const t = useTranslations("Inbox.aiBanner");
  const commercial = useTranslations("AiCommercial");
  const mobile = useTranslations("Mobile");
  const tErrors = useTranslations("Ui.errors");
  const { can } = useWorkspacePermissions();
  const canControl = can("conversations.write");
  const status = useAiStatus(conversationId, `${disabled}:${assignedAgentId ?? ""}`);
  const [busy, setBusy] = useState(false);
  // Optimistic local mirror of the pause flag so the banner flips
  // instantly on click; re-seeds whenever the thread (or its server
  // state via realtime) changes.
  const [paused, setPaused] = useState(disabled);
  useEffect(() => setPaused(disabled), [conversationId, disabled]);

  const toggle = useCallback(
    async (paused: boolean, inactive = false) => {
      setBusy(true);
      try {
        const res = await fetch(`/api/ai/autoreply/${conversationId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // "Take over" also assigns the thread to the acting agent.
          body: JSON.stringify({ paused, assign_to_me: paused && !inactive, ...(inactive ? { reason: "inactive" } : {}) }),
        });
        if (!res.ok) {
          toast.error(tErrors(statusErrorKey(res.status)));
          return;
        }
        setPaused(paused);
        onChange?.({
          ai_autoreply_disabled: paused,
          // Take over assigns to the acting agent; resume releases only
          // the caller's own assignment. The realtime UPDATE reconciles
          // the exact value either way.
          ...(paused
            ? currentUserId && !inactive
              ? { assigned_agent_id: currentUserId }
              : {}
            : { assigned_agent_id: null }),
        });
        toast.success(inactive ? commercial("idleReason") : paused ? t("tookOver") : t("resumed"));
      } catch {
        toast.error(t("networkError"));
      } finally {
        setBusy(false);
      }
    },
    [conversationId, currentUserId, onChange, t, tErrors, commercial],
  );

  // Account has no auto-reply → nothing to show. (Still loading → nothing.)
  if (!status || status.state === "off") return null;

  // Paused here (a human took over, or the model handed off).
  if (paused) {
    return (
      <Banner tone="muted">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-foreground">{t("pausedTitle")}</p>
          <PauseDetail status={status} handoffSummary={handoffSummary} />
        </div>
        <ProposeLearning conversationId={conversationId} />
        {canControl && <BannerButton onClick={() => toggle(false)} busy={busy} icon={Undo2}>
          {t("resume")}
        </BannerButton>}
      </Banner>
    );
  }

  // Active, but a human already owns it → the bot won't fire; no banner.
  if (assignedAgentId) return can("learning.propose") ? (
    <div className="flex justify-end border-b px-3"><ProposeLearning conversationId={conversationId} /></div>
  ) : null;

  // An automation answers for the account, so the AI stays quiet everywhere.
  if (status.state === "inhibited") {
    return (
      <Banner tone="muted">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-foreground">{commercial("status.inhibited")}</p>
          <p className="text-muted-foreground">
            {commercial("status.inhibitedBy", { name: status.automation?.name ?? "" })}{" "}
            <Link href="/automations" className="underline underline-offset-2 hover:text-foreground">
              {commercial("status.viewAutomations")}
            </Link>
          </p>
        </div>
        <ProposeLearning conversationId={conversationId} />
      </Banner>
    );
  }
  // The chat just changed and the new state is still on its way.
  if (status.state !== "active") return null;

  const unanswered = status.last?.outcome && UNANSWERED.has(status.last.outcome) ? status.last.outcome : null;

  // Active on this thread.
  return (
    <Banner tone="primary">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <Sparkles className="h-3.5 w-3.5 flex-shrink-0 text-primary" />
        <span className="truncate font-medium text-foreground">
          <span className="max-lg:hidden">{t("activeText")}</span>
          <span className="text-primary lg:hidden">{mobile("aiReplying")}</span>
          {unanswered && (
            <span className="block truncate font-normal text-muted-foreground">
              {commercial("status.unanswered", { reason: commercial(`status.outcomes.${unanswered}`) })}
            </span>
          )}
        </span>
      </div>
      <ProposeLearning conversationId={conversationId} />
      {canControl && <button type="button" title={commercial("pauseIdle")} aria-label={commercial("pauseIdle")}
        disabled={busy} onClick={() => toggle(true, true)} className="px-1 text-current">
        <Clock className="size-4" />
      </button>}
      {canControl && <BannerButton onClick={() => toggle(true)} busy={busy} icon={Hand} accent>
        <span className="max-lg:hidden">{t("takeOver")}</span>
        <span className="lg:hidden">{mobile("takeControl")}</span>
      </BannerButton>}
    </Banner>
  );
}

/** Outcomes that leave a customer waiting while the AI is still on. */
const UNANSWERED = new Set(["rate_limited", "attachment_unsupported", "failed"]);
const KNOWN_SUMMARIES = new Set<string>([...Object.values(handoffLabels), "Pausa por inactividad"]);

/** Why the AI is quiet here, whether it comes back alone, and the note left. */
function PauseDetail({ status, handoffSummary }: { status: AiStatus; handoffSummary?: string | null }) {
  const t = useTranslations("AiCommercial.status");
  const format = useFormatter();
  const reason = status.state === "paused" && status.reason !== "assigned" ? status.reason : null;
  const errorCode = reason === "technical" ? status.last?.errorCode : null;
  // The stored summary repeats the reason, except for a note from a flow.
  const note = handoffSummary && !(reason && KNOWN_SUMMARIES.has(handoffSummary)) ? handoffSummary : null;
  const lines = [
    reason && t(`reasons.${reason}`),
    errorCode && t.has(`errors.${errorCode}`) && t(`errors.${errorCode}`),
    note,
    reason && status.resumesAt && (new Date(status.resumesAt) <= new Date()
      ? t("resumesNext")
      : t("resumesAt", { time: formatMoment(status.resumesAt, format) })),
    status.automation && t("alsoInhibited", { name: status.automation.name }),
  ].filter(Boolean).join(" · ");
  return lines ? <p className="text-muted-foreground">{lines}</p> : null;
}

function formatMoment(iso: string, format: ReturnType<typeof useFormatter>): string {
  const date = new Date(iso);
  const today = dayKey(date) === dayKey(new Date());
  return format.dateTime(date, {
    hour: "2-digit", minute: "2-digit", ...(today ? {} : { weekday: "long" }),
  });
}

function Banner({
  tone,
  children,
}: {
  tone: "primary" | "muted";
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 border-b px-3 py-2 text-xs sm:px-4 max-lg:border-b-0",
        tone === "primary"
          ? "border-primary/20 bg-primary/5 max-lg:bg-primary-soft"
          : "border-border bg-muted/40",
      )}
    >
      {children}
    </div>
  );
}

function BannerButton({
  onClick,
  busy,
  icon: Icon,
  accent,
  children,
}: {
  onClick: () => void;
  busy: boolean;
  icon: typeof Hand;
  /** The mobile design outlines the main action in the account's accent. */
  accent?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className={cn(
        "inline-flex flex-shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60 max-lg:min-h-8",
        accent && "max-lg:border-primary max-lg:bg-transparent max-lg:font-semibold max-lg:text-primary max-lg:[&>svg:not(.animate-spin)]:hidden",
      )}
    >
      {busy ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : (
        <Icon className="h-3 w-3" />
      )}
      {children}
    </button>
  );
}
