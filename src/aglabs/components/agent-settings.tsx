"use client";

// AG LABS: the customer-service agent's settings, Rakazo style: the avatar
// on top (the pencil opens the studio) and rows grouped by what the agent
// thinks with, what it knows and what it does. Simple choices change in
// place; the others open in the same panel.
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { ArrowLeft, BookOpen, ChevronRight, Cpu, FileText, Hand, Pencil, Repeat, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AiKnowledgeCard } from "@/components/settings/ai-knowledge";
import { cn } from "@/lib/utils";
import { useAssistant } from "@/aglabs/assistant/context";
import { PROVIDER_NAMES } from "@/aglabs/agent/ai-config-client";
import { isConnected, type AgentState } from "@/aglabs/agent/use-agent";
import { AgentAvatar } from "./assistant-avatar";
import { AssistantStudioPanel } from "./assistant-studio";
import { AiConnect } from "./ai-connect";
import { HandoffSelect, ReplyLimitSelect } from "./agent-controls";
import { KNOWLEDGE_LEAN } from "./agent-setup";

type View = "main" | "look" | "ia" | "instrucoes" | "conhecimento";

const TITLES: Record<Exclude<View, "main">, string> = {
  look: "Personalizar",
  ia: "Inteligência",
  instrucoes: "Instruções",
  conhecimento: "Base de conhecimento",
};

export function AgentSettings({
  agent,
  accountId,
  onClose,
}: {
  agent: AgentState;
  accountId: string | null;
  onClose: () => void;
}) {
  const { profile } = useAssistant();
  const { config, members, saving, save, reload } = agent;
  const [view, setView] = useState<View>("main");
  const [docs, setDocs] = useState<number | null>(null);
  const [prompt, setPrompt] = useState<string | null>(null);
  const connected = isConnected(config);

  // The documents count, again whenever the panel comes back to its rows.
  useEffect(() => {
    if (view !== "main") return;
    let live = true;
    fetch("/api/ai/knowledge", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (live && data) setDocs(Array.isArray(data.documents) ? data.documents.length : 0);
      })
      .catch(() => undefined); // the row just shows no count
    return () => {
      live = false;
    };
  }, [view]);

  const provider = config?.provider;
  const brain = !connected || !provider ? "Não conectada" : provider === "chatgpt" ? "ChatGPT" : PROVIDER_NAMES[provider];
  const promptSaved = config?.system_prompt ?? "";
  const promptValue = prompt ?? promptSaved;
  const promptDirty = promptValue !== promptSaved;

  const back = () => {
    setPrompt(null);
    setView("main");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-2">
        {view === "main" ? (
          <p className="flex-1 px-2 text-sm font-semibold text-foreground">Configurações</p>
        ) : (
          <>
            <button
              type="button"
              aria-label="Voltar"
              onClick={back}
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <ArrowLeft className="size-4" />
            </button>
            <p className="flex-1 text-sm font-semibold text-foreground">{TITLES[view]}</p>
          </>
        )}
        <button
          type="button"
          aria-label="Fechar"
          onClick={onClose}
          className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>

      {view === "main" && (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 aglabs-scroll">
          <div className="flex flex-col items-center gap-1 pt-5 pb-4">
            <button
              type="button"
              onClick={() => setView("look")}
              aria-label="Personalizar o agente"
              className="aglabs-avatar-host relative rounded-2xl"
            >
              <AgentAvatar size={72} decorative />
              <span className="absolute -right-1 -bottom-1 flex size-6 items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-sm">
                <Pencil className="size-3" />
              </span>
            </button>
            <p className="mt-2 text-sm font-semibold text-foreground">{profile.agent.name}</p>
            <p className="text-xs text-muted-foreground">Atende seus clientes no WhatsApp</p>
          </div>

          <Group title="Cérebro">
            <Row icon={Cpu} label="IA" value={brain} onClick={() => setView("ia")} />
          </Group>
          <Group title="Sabe">
            <Row
              icon={FileText}
              label="Instruções"
              value={promptSaved.trim() ? "Escritas" : "Vazio"}
              onClick={() => setView("instrucoes")}
            />
            <Row
              icon={BookOpen}
              label="Base de conhecimento"
              value={docs === null ? "" : docs === 0 ? "Vazia" : docs === 1 ? "1 documento" : `${docs} documentos`}
              onClick={() => setView("conhecimento")}
            />
          </Group>
          <Group title="Faz">
            <Row icon={Hand} label="Passar para">
              <HandoffSelect
                compact
                value={config?.handoff_agent_id ?? ""}
                onChange={(id) => save({ handoff_agent_id: id || null }, "Salvo")}
                members={members}
                disabled={!connected || saving}
              />
            </Row>
            <Row icon={Repeat} label="Respostas por conversa">
              <ReplyLimitSelect
                value={config?.auto_reply_max_per_conversation ?? 3}
                onChange={(n) => save({ auto_reply_max_per_conversation: n }, "Salvo")}
                disabled={!connected || saving}
              />
            </Row>
          </Group>
        </div>
      )}

      {view === "look" && <AssistantStudioPanel target="agent" onDone={back} />}

      {view === "ia" && (
        <div className="min-h-0 flex-1 overflow-y-auto p-4 aglabs-scroll">
          <AiConnect compact onConnected={reload} />
        </div>
      )}

      {view === "instrucoes" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-2 p-4">
            <Label htmlFor="aglabs-agent-instructions">Contexto do negócio e instruções</Label>
            <Textarea
              id="aglabs-agent-instructions"
              value={promptValue}
              maxLength={8000}
              onChange={(e) => setPrompt(e.target.value)}
              className="min-h-40 flex-1 resize-none"
            />
            <p className="text-xs text-muted-foreground">
              Quem é a empresa e como falar. Preços e dúvidas frequentes ficam melhor na base de conhecimento.
            </p>
          </div>
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3">
            {promptDirty && (
              <Button variant="ghost" size="sm" onClick={() => setPrompt(null)}>
                Desfazer
              </Button>
            )}
            <Button
              size="sm"
              disabled={!promptDirty || !promptValue.trim() || saving || !connected}
              onClick={async () => {
                if (await save({ system_prompt: promptValue.trim() }, "Instruções salvas")) back();
              }}
            >
              {saving ? "Salvando…" : "Salvar"}
            </Button>
          </div>
        </div>
      )}

      {view === "conhecimento" && (
        <div className={cn("aglabs-scroll min-h-0 flex-1 overflow-y-auto p-4", KNOWLEDGE_LEAN)}>
          <AiKnowledgeCard accountId={accountId} canEdit hasEmbeddingsKey={config?.has_embeddings_key === true} />
        </div>
      )}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-3 flex flex-col gap-1.5">
      <h3 className="px-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  );
}

function Row({
  icon: Icon,
  label,
  value,
  onClick,
  children,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  value?: string;
  onClick?: () => void;
  children?: ReactNode;
}) {
  const body = (
    <>
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{label}</span>
      {children ?? (
        <>
          {value && <span className="max-w-32 truncate text-xs text-muted-foreground">{value}</span>}
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        </>
      )}
    </>
  );
  const cls = "flex min-h-11 w-full items-center gap-2.5 rounded-xl border border-border bg-card px-3 py-1.5 text-left";
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(cls, "transition-colors hover:bg-muted/60")}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}
