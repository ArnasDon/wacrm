"use client";

// AG LABS: the customer-service agent's settings, Rakazo style: the avatar
// on top (the pencil opens the studio) and rows grouped by what the agent
// thinks with, what it knows and what it does. Simple choices change in
// place; the others open in the same panel.
import { useEffect, useState } from "react";
import { BookOpen, Cpu, FileText, Hand, Kanban, Pencil, Repeat, UserPen } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import type { AgentTool } from "@/aglabs/agent/tools";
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
import { BlanksHint, KNOWLEDGE_LEAN } from "./agent-setup";
import { templateBlanks } from "@/aglabs/agent/prompt-templates";
import { Group, PanelHeader, Row } from "./settings-rows";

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
  initialView = "main",
}: {
  agent: AgentState;
  accountId: string | null;
  onClose: () => void;
  /** Where the panel opens (the test chat's "Ensine" goes to the instructions). */
  initialView?: "main" | "instrucoes";
}) {
  const { profile, save: saveProfile } = useAssistant();
  const [toolSaving, setToolSaving] = useState(false);
  const setTool = async (tool: AgentTool, on: boolean) => {
    const next = on ? [...new Set([...profile.agentTools, tool])] : profile.agentTools.filter((t) => t !== tool);
    setToolSaving(true);
    try {
      await saveProfile({ agentTools: next });
    } catch (err) {
      console.error("[aglabs/agent] tools save failed", err);
      toast.error("Não foi possível salvar. Tente de novo.");
    } finally {
      setToolSaving(false);
    }
  };
  const { config, members, saving, save, reload } = agent;
  const [view, setView] = useState<View>(initialView);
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
  const blanks = templateBlanks(promptValue);

  const back = () => {
    setPrompt(null);
    setView("main");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader title={view === "main" ? "Configurações" : TITLES[view]} onBack={view === "main" ? undefined : back} onClose={onClose} />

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
          <Group title="Faz" caption="Depois de cada resposta, com uma nota na ficha. Fechar o negócio fica com a equipe.">
            <Row icon={Hand} label="Passar para">
              <HandoffSelect
                compact
                value={config?.handoff_agent_id ?? ""}
                onChange={(id) => save({ handoff_agent_id: id || null }, "Salvo")}
                members={members}
                disabled={!connected || saving}
              />
            </Row>
            <Row icon={Kanban} label="Abre e avança negócios">
              <Switch
                checked={profile.agentTools.includes("deals")}
                disabled={toolSaving}
                onCheckedChange={(on) => void setTool("deals", on)}
                aria-label="Abre e avança negócios"
              />
            </Row>
            <Row icon={UserPen} label="Completa a ficha">
              <Switch
                checked={profile.agentTools.includes("contact")}
                disabled={toolSaving}
                onCheckedChange={(on) => void setTool("contact", on)}
                aria-label="Completa a ficha"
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
          <AiConnect compact onConnected={reload} onDone={back} />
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
            {blanks.length > 0 ? (
              <BlanksHint blanks={blanks} />
            ) : (
              <p className="text-xs text-muted-foreground">
                Quem é a empresa e como falar. Preços e dúvidas frequentes ficam melhor na base de conhecimento.
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3">
            {promptDirty && (
              <Button variant="ghost" size="sm" onClick={() => setPrompt(null)}>
                Desfazer
              </Button>
            )}
            <Button
              size="sm"
              disabled={!promptDirty || !promptValue.trim() || blanks.length > 0 || saving || !connected}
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
