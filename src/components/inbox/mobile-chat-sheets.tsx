"use client";

import { useState } from "react";
import Link from "next/link";
import { Bot, BriefcaseBusiness, CircleCheck, Clock, RefreshCw, RotateCcw, Trash2, UserRound, UserRoundPlus, UserRoundX, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ActionSheet, SheetItem, SheetOptions } from "@/components/layout/mobile-sheet";
import { isFinalStage } from "@/components/pipelines/stages";
import { WonPrompt } from "@/components/pipelines/won-prompt";
import { PresenceDot } from "@/components/presence/presence-dot";
import type { useContactDeal } from "@/hooks/use-contact-deal";
import type { PresenceStatus } from "@/lib/presence";
import type { ConversationStatus, Deal, Profile } from "@/types";

export type ChatSheet = "menu" | "quick" | "assign" | "stage" | null;

/**
 * Who is expected to answer: a teammate, the AI or nobody. `ai-silenced` is
 * nobody too, but the chat would go back to the AI: it is not paused here.
 */
export type ChatOwner = { kind: "agent"; userId: string } | { kind: "ai" } | { kind: "ai-silenced" } | { kind: "none" };

interface MobileChatSheetsProps {
  sheet: ChatSheet;
  onSheetChange: (sheet: ChatSheet) => void;
  status: ConversationStatus;
  snoozed: boolean;
  owner: ChatOwner;
  profiles: Profile[];
  currentUserId?: string;
  getPresence: (userId: string) => PresenceStatus;
  aiAvailable: boolean;
  canWrite: boolean;
  canViewContact: boolean;
  canReadPipeline: boolean;
  canMoveDeal: boolean;
  contactDeal: ReturnType<typeof useContactDeal>;
  onAssign: (owner: ChatOwner) => void;
  onSnooze: () => void;
  onStatusChange: (status: ConversationStatus) => void;
  onViewContact: () => void;
  onRefresh?: () => void;
  refreshing: boolean;
  onDelete?: () => void;
}

export function MobileChatSheets(props: MobileChatSheetsProps) {
  const { sheet, onSheetChange, owner, canWrite, canReadPipeline, contactDeal } = props;
  const t = useTranslations("Mobile");
  const list = useTranslations("Inbox.conversationList");
  const [moving, setMoving] = useState(false);
  /** Moved to the last stage, and still open. */
  const [undecided, setUndecided] = useState<Deal | null>(null);
  const control = (name: Exclude<ChatSheet, null>) => ({
    open: sheet === name,
    onOpenChange: (open: boolean) => { if (!open) onSheetChange(null); },
  });
  const closed = props.status === "closed";
  // Closing a menu and opening the next sheet in the same tick would let
  // the first one's close handler win, so the next one opens after it.
  const openNext = (next: ChatSheet) => requestAnimationFrame(() => onSheetChange(next));

  async function moveDeal(stageId: string) {
    const { deal, stages } = contactDeal;
    if (moving || !deal || stageId === deal.stage_id) return;
    setMoving(true);
    const moved = await contactDeal.moveTo(stageId);
    setMoving(false);
    if (!moved) {
      toast.error(t("stageError"));
      return;
    }
    toast.success(t("stageUpdated"));
    if (isFinalStage(stageId, stages)) setUndecided(deal);
  }

  const teammates = [...props.profiles].sort((a, b) => Number(b.user_id === props.currentUserId) - Number(a.user_id === props.currentUserId));

  return (
    <>
      <ActionSheet title={t("chatActions")} {...control("menu")}>
        {canWrite && <SheetItem icon={UserRoundPlus} onClick={() => openNext("assign")}>{t("assignOperator")}</SheetItem>}
        {canWrite && <SheetItem icon={Clock} onClick={props.onSnooze}>{t("snooze")}</SheetItem>}
        {canWrite && props.snoozed && <SheetItem icon={RotateCcw} onClick={() => props.onStatusChange("open")}>{t("resumeNow")}</SheetItem>}
        {canWrite && <SheetItem icon={CircleCheck} onClick={() => props.onStatusChange(closed ? "open" : "closed")}>{t(closed ? "reopen" : "resolve")}</SheetItem>}
        {props.canViewContact && <SheetItem icon={Users} onClick={props.onViewContact}>{t("viewContact")}</SheetItem>}
        {canWrite && props.aiAvailable && owner.kind !== "ai" && <SheetItem icon={Bot} onClick={() => props.onAssign({ kind: "ai" })}>{t("handToAi")}</SheetItem>}
        {props.onRefresh && <SheetItem icon={RefreshCw} disabled={props.refreshing} onClick={props.onRefresh}>{t("refresh")}</SheetItem>}
        {props.onDelete && <SheetItem icon={Trash2} destructive onClick={props.onDelete}>{list("deleteAction")}</SheetItem>}
      </ActionSheet>

      <ActionSheet title={t("quickActions")} {...control("quick")}>
        {canReadPipeline && <SheetItem icon={BriefcaseBusiness} trailing={<span className="text-muted-foreground text-xs">{contactDeal.deal?.stage?.name ?? (contactDeal.loaded ? t("noStage") : "")}</span>} onClick={() => openNext("stage")}>{t("changeStage")}</SheetItem>}
        {canWrite && <SheetItem icon={Clock} onClick={props.onSnooze}>{t("snooze")}</SheetItem>}
      </ActionSheet>

      <ActionSheet title={t("assignTitle")} {...control("assign")}>
        <SheetOptions
          // Silenced, none is marked: "unassigned" can still be chosen to pause it.
          value={owner.kind === "agent" ? owner.userId : owner.kind === "ai-silenced" ? null : owner.kind}
          onSelect={(value) => props.onAssign(value === "ai" ? { kind: "ai" } : value === "none" ? { kind: "none" } : { kind: "agent", userId: value })}
          options={[
            ...teammates.map((profile) => ({
              value: profile.user_id,
              label: profile.user_id === props.currentUserId ? t("me") : profile.full_name || profile.email,
              icon: UserRound,
              detail: <PresenceDot status={props.getPresence(profile.user_id)} />,
            })),
            ...(props.aiAvailable ? [{ value: "ai", label: t("aiAssistant"), icon: Bot, iconClassName: "text-primary" }] : []),
            { value: "none", label: t("unassigned"), icon: UserRoundX },
          ]}
        />
      </ActionSheet>

      <ActionSheet title={t("changeStage")} {...control("stage")}>
        {contactDeal.deal ? (
          <>
            <p className="text-muted-foreground mb-1 truncate text-xs">{contactDeal.deal.title}</p>
            {props.canMoveDeal
              ? <SheetOptions value={contactDeal.deal.stage_id} onSelect={(stageId) => void moveDeal(stageId)}
                  options={contactDeal.stages.map((stage) => ({ value: stage.id, label: stage.name, icon: BriefcaseBusiness }))} />
              : <p className="py-3 text-sm">{contactDeal.deal.stage?.name}</p>}
          </>
        ) : contactDeal.loaded && (
          <div className="space-y-4 py-2">
            <p className="text-muted-foreground text-sm">{t("noDeal")}</p>
            <Link href="/pipelines" className="text-primary inline-flex min-h-11 items-center text-sm font-semibold">{t("openPipelines")}</Link>
          </div>
        )}
      </ActionSheet>
      <WonPrompt deal={undecided} onClose={() => setUndecided(null)} onWon={contactDeal.reload} />
    </>
  );
}
