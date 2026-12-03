"use client";

// AG LABS: the customer-service agent in Modo Assistente, a character of
// its own (name and avatar, migration 9012) next to the assistant. Until
// it can answer (AI connected and instructions written) the page is its
// setup, one step at a time; then it is a test chat, and the avatar opens
// the settings panel. Everything is saved in upstream's ai_configs and
// knowledge base, so Modo Avançado (/agents) shows the same agent.
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, Loader2, Pencil } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { canEditSettings } from "@/lib/auth/roles";
import { memberLabel } from "@/lib/account/members";
import { useAssistant } from "@/aglabs/assistant/context";
import { firstMissing, isConnected, useAgent, type AgentStep } from "@/aglabs/agent/use-agent";
import { AGENT_STATS_DAYS, agentStatsLine, useAgentStats } from "@/aglabs/agent/agent-stats";
import { AgentAvatar } from "./assistant-avatar";
import { AgentSetup } from "./agent-setup";
import { AgentSettings } from "./agent-settings";
import { SidePanel } from "./side-panel";
import { AgentTestChat, type TestTurn } from "./agent-test-chat";

export function AgentPage() {
  const { account, accountId, accountRole } = useAuth();
  const canEdit = accountRole ? canEditSettings(accountRole) : false;
  const { profile } = useAssistant();
  const agent = useAgent(accountId);
  const stats = agentStatsLine(useAgentStats(accountId));
  const { config, members, responders, saving, save } = agent;
  // The setup step the admin is on; null follows what is missing.
  const [chosen, setChosen] = useState<AgentStep | "done" | null>(null);
  const [panel, setPanel] = useState<false | "main" | "instrucoes">(false);
  const [turns, setTurns] = useState<TestTurn[]>([]);
  const [busy, setBusy] = useState(false);

  if (!config) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Carregando…
      </div>
    );
  }

  const missing = firstMissing(config);
  const step = chosen === "done" ? null : (chosen ?? (canEdit ? missing : null));
  const name = profile.agent.name;

  if (step) {
    const summary = profile.businessSummary.trim();
    return (
      <AgentSetup
        agent={agent}
        step={step}
        onStep={setChosen}
        onDone={() => {
          setChosen("done");
          toast.success("Pronto! Agora teste o seu atendimento.");
        }}
        onConnectedOk={(loaded) => {
          // Only the AI was missing: back to the agent with its settings open.
          // Uses the configuration AiConnect reloaded, not this page's copy,
          // whose reload may still be on its way.
          agent.adopt(loaded);
          const next = firstMissing(loaded);
          if (next && next !== "ia") return setChosen(next);
          setChosen("done");
          setPanel("main");
        }}
        about={summary ? `${account?.name ?? "A empresa"}: ${summary}` : ""}
        accountId={accountId}
      />
    );
  }

  if (missing) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
        <AgentAvatar size={72} />
        <p className="font-semibold text-foreground">{name} ainda não foi configurado.</p>
        <p className="text-sm text-muted-foreground">
          Um administrador conecta a IA e escreve as instruções. Depois você pode testar o atendimento aqui.
        </p>
      </div>
    );
  }

  const autoReply = isConnected(config) && config.is_active === true && config.auto_reply_enabled === true;
  const handoffId = config.handoff_agent_id ?? "";
  const handoffMember = members.find((m) => m.user_id === handoffId);
  const handoffLabel = !handoffId ? "a fila da equipe" : handoffMember ? memberLabel(handoffMember) : "um atendente";

  return (
    <div className="relative -m-4 flex h-[calc(100%+2rem)] min-h-0 sm:-m-6 sm:h-[calc(100%+3rem)]">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 px-4 pt-3 sm:px-6">
          <button
            type="button"
            onClick={() => canEdit && setPanel((v) => (v ? false : "main"))}
            disabled={!canEdit}
            title={canEdit ? "Configurações" : undefined}
            aria-expanded={canEdit ? panel !== false : undefined}
            className={cn(
              "aglabs-avatar-host flex min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1 text-left",
              canEdit && "hover:bg-muted"
            )}
          >
            <AgentAvatar size={30} state={busy ? "thinking" : "idle"} decorative />
            <span className="truncate text-sm font-semibold text-foreground">{name}</span>
            {canEdit && <Pencil className="size-3 shrink-0 text-muted-foreground/70" aria-hidden="true" />}
          </button>
          {stats && (
            <p className="min-w-0 truncate text-xs text-muted-foreground" title={stats}>
              {AGENT_STATS_DAYS} dias: {stats}
            </p>
          )}
          <label
            className={cn(
              "ml-auto flex shrink-0 items-center gap-2 rounded-full border border-border px-3 py-1.5 text-xs font-medium",
              autoReply ? "text-foreground" : "text-muted-foreground"
            )}
          >
            <Switch
              checked={autoReply}
              disabled={!canEdit || saving}
              onCheckedChange={(on) =>
                save(
                  { auto_reply_enabled: on === true, ...(on && { is_active: true }) },
                  on ? `${name} vai responder sozinho` : `${name} pausado`
                )
              }
            />
            {autoReply ? "Respondendo sozinho" : "Pausado"}
          </label>
        </div>

        {autoReply && responders.length > 0 && (
          <p className="mx-4 mt-2 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-foreground sm:mx-6">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-700 dark:text-amber-500" />
            <span>
              Enquanto {responders.length > 1 ? "as automações" : "a automação"} {responders.map((n) => `“${n}”`).join(", ")}{" "}
              {responders.length > 1 ? "responderem" : "responder"} mensagens, eu fico em silêncio para o cliente não receber duas
              respostas.{" "}
              <Link href="/automations" className="font-medium text-primary hover:underline">
                Ver automações
              </Link>
            </span>
          </p>
        )}

        <div className="flex min-h-0 flex-1 justify-center px-4 pb-4 sm:px-6">
          <div className="flex min-h-0 w-full max-w-3xl flex-col">
            <AgentTestChat
              turns={turns}
              setTurns={setTurns}
              busy={busy}
              setBusy={setBusy}
              handoffLabel={handoffLabel}
              onTeach={canEdit ? () => setPanel("instrucoes") : undefined}
              autoReply={autoReply}
            />
          </div>
        </div>
      </div>

      <SidePanel open={panel !== false} onClose={() => setPanel(false)} title={`Configurações de ${name}`}>
        <AgentSettings
          key={panel || "closed"}
          agent={agent}
          accountId={accountId}
          initialView={panel || "main"}
          onClose={() => setPanel(false)}
        />
      </SidePanel>
    </div>
  );
}
