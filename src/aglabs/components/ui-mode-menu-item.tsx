"use client";

import { Sparkles, SlidersHorizontal } from "lucide-react";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useUiMode } from "@/aglabs/ui-mode";

/** Avatar-menu item that switches between Assistente and Avançado. */
export function UiModeMenuItem() {
  const { uiMode, switchUiMode } = useUiMode();
  const toAdvanced = uiMode === "assistente";
  const Icon = toAdvanced ? SlidersHorizontal : Sparkles;
  return (
    <DropdownMenuItem
      onClick={() => switchUiMode()}
      className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
    >
      <Icon className="size-4" />
      {toAdvanced ? "Mudar para Modo Avançado" : "Mudar para Modo Assistente"}
    </DropdownMenuItem>
  );
}
