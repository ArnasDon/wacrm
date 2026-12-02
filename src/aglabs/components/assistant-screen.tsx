"use client";

import { Pencil } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useAssistant } from "@/aglabs/assistant/context";
import { useAssistantChat } from "@/aglabs/assistant/chat";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { AssistantAvatar } from "./assistant-avatar";
import { AssistantChat } from "./assistant-chat";
import { AssistantStudioPanel } from "./assistant-studio";

export function AssistantScreen() {
  const { canManageMembers } = useAuth();
  const { profile } = useAssistant();
  const { busy } = useAssistantChat();
  const identity = (
    <>
      <AssistantAvatar size={30} state={busy ? "thinking" : "idle"} decorative />
      <span className="min-w-0 truncate text-sm font-semibold text-foreground">{profile.name}</span>
    </>
  );

  return (
    <div className="-m-4 flex h-[calc(100%+2rem)] min-h-0 flex-col sm:-m-6 sm:h-[calc(100%+3rem)]">
      <div className="flex items-center gap-3 px-4 pt-3 sm:px-6">
        {canManageMembers ? (
          <Sheet>
            <SheetTrigger
              render={<Button variant="ghost" className="min-w-0 gap-2.5 px-1.5" />}
              aria-label={`Personalizar ${profile.name}`}
            >
              {identity}
              <Pencil className="size-3 shrink-0 text-muted-foreground/70" aria-hidden="true" />
            </SheetTrigger>
            <SheetContent
              aria-describedby={undefined}
              className="h-dvh gap-0 bg-background data-[side=right]:w-full motion-reduce:transition-none sm:data-[side=right]:w-[296px]"
            >
              <SheetHeader className="border-b py-3 pr-12">
                <SheetTitle>Personalizar</SheetTitle>
              </SheetHeader>
              <AssistantStudioPanel />
            </SheetContent>
          </Sheet>
        ) : (
          <div className="flex min-w-0 items-center gap-2.5 px-1.5">{identity}</div>
        )}
      </div>
      <div className="flex min-h-0 flex-1 justify-center px-4 pb-4 sm:px-6">
        <div className="flex min-h-0 w-full max-w-3xl flex-col">
          <AssistantChat variant="page" />
        </div>
      </div>
    </div>
  );
}
