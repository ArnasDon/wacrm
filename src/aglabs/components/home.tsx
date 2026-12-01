"use client";

// AG LABS: Início of Modo Assistente (#37). Greeting, a Claude-style
// request box, task cards and, near the fold, a few indicators with a
// link to the full overview (the upstream dashboard).
import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUp, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import {
  browserTimeZone,
  loadOverview,
  type DashboardOverview,
} from "@/lib/dashboard/overview";
import { AssistantAvatar } from "./assistant-avatar";
import { useAssistant } from "@/aglabs/assistant/context";
import { TASKS } from "@/aglabs/tasks";
import { ONBOARDING_PATH, useOnboardingStatus } from "./onboarding-gate";

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Bom dia";
  if (h < 18) return "Boa tarde";
  return "Boa noite";
}

export function AssistenteHome() {
  const { account, profile } = useAuth();
  const { profile: assistant } = useAssistant();
  const [request, setRequest] = useState("");
  const onboarding = useOnboardingStatus();
  const [overview, setOverview] = useState<DashboardOverview | null>(null);

  useEffect(() => {
    loadOverview(createClient(), 7, browserTimeZone())
      .then(setOverview)
      .catch(() => setOverview(null));
  }, []);

  const company = account?.name || profile?.full_name?.split(" ")[0] || "";
  const waiting = overview?.attention.waiting ?? 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!request.trim()) return;
    toast(`${assistant.name} ainda está aprendendo a atender pedidos por aqui.`, {
      description: "Enquanto isso, use os atalhos abaixo.",
    });
  };

  return (
    <div className="mx-auto flex min-h-full max-w-3xl flex-col">
      <section className="flex flex-col items-center gap-6 pt-[12vh] pb-10">
        <div className="flex items-center gap-3">
          <AssistantAvatar size={44} />
          <h2 className="text-center text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            {greeting()}
            {company ? `, ${company}` : ""}. O que temos para hoje?
          </h2>
        </div>

        <form
          onSubmit={submit}
          className="w-full rounded-2xl border border-border bg-card p-3 shadow-sm focus-within:ring-2 focus-within:ring-primary/30"
        >
          <textarea
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) submit(e);
            }}
            rows={2}
            placeholder={`O que você precisa? Ex.: "crie uma mensagem de boas-vindas"`}
            className="w-full resize-none bg-transparent px-1 text-base text-foreground outline-none placeholder:text-muted-foreground"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              aria-label="Enviar pedido"
              disabled={!request.trim()}
              className="flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity disabled:opacity-40"
            >
              <ArrowUp className="size-4" />
            </button>
          </div>
        </form>

        {waiting > 0 && (
          <Link
            href="/inbox"
            className="rounded-full bg-primary/10 px-4 py-1.5 text-sm font-medium text-primary hover:bg-primary/15"
          >
            {waiting === 1
              ? "1 conversa aguardando resposta"
              : `${waiting} conversas aguardando resposta`}
          </Link>
        )}

        {onboarding.pending && (
          <Link
            href={ONBOARDING_PATH}
            className="flex w-full items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 hover:bg-primary/10"
          >
            <AssistantAvatar size={32} decorative />
            <div className="flex-1">
              <p className="text-sm font-medium text-foreground">Terminar a configuração</p>
              <p className="text-xs text-muted-foreground">
                Conte sobre a empresa e personalize seu assistente. Leva 2 minutos.
              </p>
            </div>
            <ChevronRight className="size-4 text-muted-foreground" />
          </Link>
        )}

        <div className="grid w-full gap-3 sm:grid-cols-2">
          {TASKS.map((task) => (
            <Link
              key={task.href}
              href={task.href}
              className="group flex items-start gap-3 rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-muted/40"
            >
              <task.icon className="mt-0.5 size-5 text-primary" />
              <div className="flex-1">
                <p className="text-sm font-medium text-foreground">{task.title}</p>
                <p className="text-xs text-muted-foreground">{task.description}</p>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {overview && (
        <section className="mt-auto border-t border-border pt-6 pb-4">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm font-medium text-muted-foreground">Últimos 7 dias</p>
            <Link
              href="/dashboard?visao=geral"
              className="flex items-center gap-1 text-sm font-medium text-primary hover:underline"
            >
              Visão geral <ChevronRight className="size-4" />
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Metric label="Novas conversas" value={overview.kpis.newConversations} />
            <Metric label="Resolvidas" value={overview.kpis.resolved} />
            <Metric label="Negócios ganhos" value={overview.kpis.dealsWon} />
            <Metric label="Aguardando" value={overview.attention.waiting} />
          </div>
        </section>
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <p className="text-2xl font-semibold text-foreground">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}
