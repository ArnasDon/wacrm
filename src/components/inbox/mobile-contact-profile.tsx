"use client";

import { ArrowLeft, BriefcaseBusiness, ChevronRight, MessageSquare, UserRoundPlus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { ComponentType } from "react";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useBackToClose } from "@/lib/inbox/back-layers";
import type { Contact, Conversation } from "@/types";
import { ContactAvatar } from "./contact-avatar";
import { ContactSidebar } from "./contact-sidebar";

interface MobileContactProfileProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contact: Contact;
  conversation: Conversation;
  ownerLabel: string;
  /** Null hides the row: the role cannot read the pipeline. */
  stageLabel: string | null;
  onAssign?: () => void;
  onChangeStage?: () => void;
  onDealSaved?: () => void;
  /** Absent for read-only roles. */
  onMessage?: () => void;
}

export function MobileContactProfile({ open, onOpenChange, contact, conversation, ownerLabel, stageLabel, onAssign, onChangeStage, onDealSaved, onMessage }: MobileContactProfileProps) {
  const t = useTranslations("Mobile");
  const format = useFormatter();
  const thread = useTranslations("Inbox.messageThread");
  const name = contact.name || contact.phone || thread("noPhone");
  useBackToClose(open, () => onOpenChange(false));
  const status = conversation.snoozed_until ? "statusSnoozed"
    : conversation.status === "closed" ? "statusClosed"
      : conversation.status === "pending" ? "statusPending" : "statusOpen";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="bg-background top-0 left-0 flex h-dvh w-full max-w-none sm:max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none p-0 pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] ring-0 lg:hidden">
        <header className="flex min-h-12 shrink-0 items-center gap-1 px-1">
          <DialogClose aria-label={t("backToChat")} className="text-muted-foreground grid size-11 place-items-center rounded-md"><ArrowLeft className="size-5" /></DialogClose>
          <DialogTitle className="text-lg font-semibold">{t("contactProfile")}</DialogTitle>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="flex items-center gap-3.5 pb-4">
            <ContactAvatar contact={contact} name={name} className="size-[58px] text-xl" />
            <div className="min-w-0">
              <h2 className="truncate text-lg font-semibold">{name}</h2>
              <p className="text-muted-foreground text-xs">WhatsApp Business</p>
            </div>
          </div>
          <h3 className="text-muted-foreground text-[11px] font-semibold tracking-wide uppercase">{t("salesInfo")}</h3>
          {stageLabel !== null && <Row icon={BriefcaseBusiness} label={t("stage")} value={stageLabel} onClick={onChangeStage} />}
          <Row icon={UserRoundPlus} label={t("assignedTo")} value={ownerLabel} onClick={onAssign} />
          <Row icon={MessageSquare} label={t("conversation")} value={t(status)} onClick={() => onOpenChange(false)} />
          <h3 className="text-muted-foreground mt-5 mb-2 text-[11px] font-semibold tracking-wide uppercase">{t("activity")}</h3>
          <div className="bg-muted rounded-xl p-3.5">
            <p className="flex items-baseline justify-between gap-3 text-[15px] font-semibold">
              {t("lastConversation")}
              {conversation.last_message_at && <time dateTime={conversation.last_message_at} className="text-muted-foreground shrink-0 text-xs font-normal">{format.dateTime(new Date(conversation.last_message_at), { dateStyle: "medium", timeStyle: "short" })}</time>}
            </p>
            {conversation.last_message_text && <p className="text-muted-foreground mt-1 line-clamp-3 text-xs leading-relaxed break-words">{conversation.last_message_text}</p>}
          </div>
          {onMessage && <button type="button" onClick={onMessage} className="bg-primary text-primary-foreground mt-3 min-h-11 rounded-lg px-4 text-[13px] font-semibold">{t("sendMessage")}</button>}
          <h3 className="text-muted-foreground mt-6 text-[11px] font-semibold tracking-wide uppercase">{t("contactDetails")}</h3>
          <div className="-mx-4 [&_[data-testid=contact-panel]]:h-auto [&_[data-testid=contact-panel]]:w-full [&_[data-testid=contact-panel]>div]:h-auto [&_[data-testid=contact-panel]>div]:w-full [&_[data-testid=contact-panel]>div]:border-l-0 [&_[data-testid=contact-panel]>div]:bg-transparent">
            <ContactSidebar contact={contact} conversationId={conversation.id} hideIdentity onDealSaved={onDealSaved} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Row({ icon: Icon, label, value, onClick }: { icon: ComponentType<{ className?: string }>; label: string; value: string; onClick?: () => void }) {
  const content = <>
    <Icon className="text-muted-foreground size-5 shrink-0" />
    <span className="shrink-0">{label}</span>
    <span className="text-muted-foreground ml-auto truncate text-xs">{value}</span>
    {onClick && <ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0" />}
  </>;
  const className = "flex min-h-12 w-full items-center gap-3 border-b text-left text-sm";
  return onClick
    ? <button type="button" onClick={onClick} className={className}>{content}</button>
    : <div className={className}>{content}</div>;
}
