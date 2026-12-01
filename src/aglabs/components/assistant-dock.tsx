"use client";

// AG LABS: the assistant follows the user across screens as a floating
// button that opens a side panel. The conversation itself lands in #38;
// for now the panel offers shortcuts to the most common tasks.
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { useUiMode } from "@/aglabs/ui-mode";
import { AssistantAvatar, ASSISTANT_DEFAULTS } from "./assistant-avatar";
import { TASKS } from "@/aglabs/tasks";

export function AssistantDock() {
  const { uiMode } = useUiMode();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  if (uiMode !== "assistente" || pathname === "/inicio") return null;

  return (
    <>
      {open && (
        <aside className="fixed right-4 bottom-24 z-50 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-3 rounded-2xl border border-border bg-popover p-4 shadow-xl">
          <div className="flex items-center gap-3">
            <AssistantAvatar size={36} />
            <div className="flex-1">
              <p className="text-sm font-semibold text-foreground">{ASSISTANT_DEFAULTS.name}</p>
              <p className="text-xs text-muted-foreground">Seu assistente no CRM</p>
            </div>
            <button
              type="button"
              aria-label="Fechar"
              onClick={() => setOpen(false)}
              className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </div>
          <p className="text-sm text-muted-foreground">
            Em breve você vai poder me pedir tudo aqui. Por enquanto, atalhos rápidos:
          </p>
          <ul className="flex flex-col gap-1">
            {TASKS.map((task) => (
              <li key={task.href}>
                <Link
                  href={task.href}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2 rounded-lg px-2 py-2 text-sm text-foreground hover:bg-muted"
                >
                  <task.icon className="size-4 text-primary" />
                  {task.title}
                </Link>
              </li>
            ))}
          </ul>
        </aside>
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Falar com ${ASSISTANT_DEFAULTS.name}`}
        className="fixed right-5 bottom-5 z-50 rounded-[28px] shadow-lg transition-transform hover:scale-105"
      >
        <AssistantAvatar size={56} state={open ? "thinking" : "idle"} />
      </button>
    </>
  );
}
