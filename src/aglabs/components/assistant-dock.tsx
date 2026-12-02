"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Pencil } from "lucide-react";
import { useAssistant } from "@/aglabs/assistant/context";
import { useAssistantChat } from "@/aglabs/assistant/chat";
import { isRouteWithin } from "@/aglabs/nav";
import { TASKS } from "@/aglabs/tasks";
import { useUiMode } from "@/aglabs/ui-mode";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useCan } from "@/hooks/use-can";
import { AssistantAvatar } from "./assistant-avatar";
import { AssistantChat } from "./assistant-chat";
import { AssistantStudioDialog } from "./assistant-studio";
import { ONBOARDING_PATH } from "./onboarding-gate";

export function AssistantDock() {
  const { uiMode } = useUiMode();
  const pathname = usePathname();
  if (uiMode !== "assistente" || pathname === "/inicio" || pathname === ONBOARDING_PATH ||
      isRouteWithin(pathname, "/assistente") || isRouteWithin(pathname, "/agente")) {
    return null;
  }

  return <AssistantPanel key={pathname} />;
}

function AssistantPanel() {
  const [open, setOpen] = useState(false);
  const [studioOpen, setStudioOpen] = useState(false);
  const { profile: { name } } = useAssistant();
  const { busy } = useAssistantChat();
  const canSend = useCan("send-messages");
  const canEditSettings = useCan("edit-settings");
  const tasks = TASKS.filter(({ permission }) => {
    if (permission === "send-messages") return canSend;
    if (permission === "edit-settings") return canEditSettings;
    return true;
  });

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={<Button variant="ghost" className="size-10 rounded-lg p-0" />}
        aria-label={`Abrir painel de ${name}`}
      >
        <AssistantAvatar size={32} state={busy ? "thinking" : "idle"} decorative />
      </SheetTrigger>
      <SheetContent className="h-dvh gap-0 data-[side=right]:w-full motion-reduce:transition-none sm:data-[side=right]:max-w-md">
        <SheetHeader className="flex-row items-center gap-3 border-b pr-14">
          <AssistantAvatar size={40} decorative />
          <div className="min-w-0">
            <SheetTitle className="break-words">{name}</SheetTitle>
            <SheetDescription>Seu assistente no CRM</SheetDescription>
          </div>
          {canEditSettings && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Personalizar assistente"
              className="ml-auto"
              onClick={() => setStudioOpen(true)}
            >
              <Pencil aria-hidden="true" />
            </Button>
          )}
        </SheetHeader>
        <nav aria-label="Atalhos do CRM" className="border-b px-4 py-2">
          <ul className="flex flex-wrap gap-2">
            {tasks.map(({ href, title }) => (
              <li key={href}>
                <Link href={href} onClick={() => setOpen(false)} prefetch={false} className="block rounded-md px-2 py-1 text-xs text-primary hover:underline focus-visible:outline-2">
                  {title}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">
          <AssistantChat onNavigate={() => setOpen(false)} />
        </div>
        {canEditSettings && <AssistantStudioDialog open={studioOpen} onOpenChange={setStudioOpen} />}
      </SheetContent>
    </Sheet>
  );
}
