"use client";

// AG LABS: Tom's screen. The avatar button opens his settings panel, the
// same one the customer-service agent has; `?painel=1` opens it on arrival
// (the pencil in the floating panel links here).
import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Pencil } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useAssistant } from "@/aglabs/assistant/context";
import { useAssistantChat } from "@/aglabs/assistant/chat";
import { AssistantAvatar } from "./assistant-avatar";
import { AssistantChat } from "./assistant-chat";
import { TomSettings } from "./tom-settings";
import { SidePanel } from "./side-panel";

export const TOM_SETTINGS_PATH = "/assistente?painel=1";

export function AssistantScreen() {
  const { canEditSettings } = useAuth();
  const { profile } = useAssistant();
  const { busy } = useAssistantChat();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const asked = params.get("painel") === "1";
  const [panel, setPanel] = useState(asked);

  // The link only opens the panel once; a reload keeps the chat clean.
  useEffect(() => {
    if (asked) router.replace(pathname, { scroll: false });
  }, [asked, pathname, router]);

  return (
    <div className="relative -m-4 flex h-[calc(100%+2rem)] min-h-0 sm:-m-6 sm:h-[calc(100%+3rem)]">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 px-4 pt-3 sm:px-6">
          <button
            type="button"
            onClick={() => canEditSettings && setPanel((v) => !v)}
            disabled={!canEditSettings}
            title={canEditSettings ? "Configurações" : undefined}
            aria-expanded={canEditSettings ? panel : undefined}
            aria-label={canEditSettings ? `Configurações de ${profile.name}` : undefined}
            className={cn(
              "aglabs-avatar-host flex min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1 text-left",
              canEditSettings && "hover:bg-muted"
            )}
          >
            <AssistantAvatar size={30} state={busy ? "thinking" : "idle"} decorative />
            <span className="truncate text-sm font-semibold text-foreground">{profile.name}</span>
            {canEditSettings && <Pencil className="size-3 shrink-0 text-muted-foreground/70" aria-hidden="true" />}
          </button>
        </div>
        <div className="flex min-h-0 flex-1 justify-center px-4 pb-4 sm:px-6">
          <div className="flex min-h-0 w-full max-w-3xl flex-col">
            <AssistantChat variant="page" />
          </div>
        </div>
      </div>

      <SidePanel open={panel && canEditSettings} onClose={() => setPanel(false)} title={`Configurações de ${profile.name}`}>
        <TomSettings onClose={() => setPanel(false)} />
      </SidePanel>
    </div>
  );
}
