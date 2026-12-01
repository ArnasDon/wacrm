"use client";

import { AssistantAvatar } from "./assistant-avatar";
import { useAssistant } from "@/aglabs/assistant/context";
import type { UiMode } from "@/aglabs/ui-mode";

const COPY: Record<UiMode, string> = {
  assistente: "Modo Assistente",
  avancado: "Modo Avançado",
};

export function ModeSplash({ mode }: { mode: UiMode }) {
  const { profile } = useAssistant();
  return (
    <div
      role="status"
      aria-live="polite"
      className="aglabs-splash fixed inset-0 z-[100] flex flex-col items-center justify-center gap-5 bg-background"
    >
      <AssistantAvatar size={96} state="working" />
      <p className="text-lg font-medium text-foreground">{COPY[mode]}</p>
      <p className="text-sm text-muted-foreground">
        {mode === "assistente"
          ? `${profile.name} está preparando tudo para você`
          : "Todas as ferramentas, do jeito completo"}
      </p>
    </div>
  );
}
