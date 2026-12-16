"use client";

import { SquarePen } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCan } from "@/hooks/use-can";
import { GatedButton } from "@/components/ui/gated-button";

export function NewMessageButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations("Inbox.conversationList");
  const tGate = useTranslations("GatedButton");
  const canSend = useCan("send-messages");

  return (
    <GatedButton type="button" size="sm" canAct={canSend}
      gateReason={tGate("reasons.sendMessages")} onClick={onClick}
      className="gap-2 bg-primary text-primary-foreground hover:bg-primary/90">
      <SquarePen className="h-4 w-4" />
      {t("newMessage")}
    </GatedButton>
  );
}
