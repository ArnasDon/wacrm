"use client";

// AG LABS: the customer-service agent's setup, one step at a time like the
// onboarding, asked by the agent itself: connect the AI, how to answer,
// what else to know. It opens on the first step not done; the knowledge
// base can wait.
import { useState } from "react";
import { ArrowLeft, ArrowRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AiKnowledgeCard } from "@/components/settings/ai-knowledge";
import { cn } from "@/lib/utils";
import { AGENT_STEPS, isConnected, type AgentState, type AgentStep } from "@/aglabs/agent/use-agent";
import type { AiConfigState } from "@/aglabs/agent/ai-config-client";
import { PROMPT_TEMPLATES, fillTemplate, templateBlanks } from "@/aglabs/agent/prompt-templates";
import { AgentAvatar, AVATAR_HERO_SIZE } from "./assistant-avatar";
import { AiConnect } from "./ai-connect";
import { HandoffSelect } from "./agent-controls";

const TITLES: Record<AgentStep, string> = {
  ia: "Vamos montar o seu atendimento",
  comportamento: "Como eu devo atender os seus clientes?",
  conhecimento: "O que mais eu preciso saber?",
};

const SUBTITLES: Record<AgentStep, string> = {
  ia: "Primeiro, a inteligência que eu vou usar: a sua assinatura do ChatGPT ou uma chave de API.",
  comportamento: "Conte quem é a empresa e como eu devo falar. Eu sigo isso em toda conversa.",
  conhecimento: "Serviços, preços e dúvidas frequentes. Dá para pular e fazer depois.",
};

/** Lean look for upstream's knowledge card inside our pages. */
export const KNOWLEDGE_LEAN = cn(
  "[&_[data-slot=card-header]]:hidden [&_[data-slot=card]]:border-0 [&_[data-slot=card]]:bg-transparent",
  "[&_[data-slot=card]]:py-0 [&_[data-slot=card]]:shadow-none [&_[data-slot=card-content]]:px-0"
);

export function AgentSetup({
  agent,
  step,
  onStep,
  onDone,
  onConnectedOk,
  about,
  accountId,
}: {
  agent: AgentState;
  step: AgentStep;
  onStep: (step: AgentStep) => void;
  onDone: () => void;
  /** OK after connecting: the agent's screen with its settings open, or the next step if one is missing. */
  onConnectedOk: (config: AiConfigState) => void;
  /** The company and what it does (onboarding), the instructions' start. */
  about: string;
  accountId: string | null;
}) {
  const { config, members, saving, save, reload } = agent;
  const [prompt, setPrompt] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<string | null>(null);
  const index = AGENT_STEPS.indexOf(step);
  const connected = isConnected(config);
  const promptValue = prompt ?? (config?.system_prompt || about);
  const handoffValue = handoff ?? config?.handoff_agent_id ?? "";
  // Templates are offered until the text is the admin's own.
  const chosenTemplate = PROMPT_TEMPLATES.find((t) => prompt === fillTemplate(t, about));
  const offerTemplates = prompt === null ? !config?.system_prompt : !!chosenTemplate;
  const blanks = templateBlanks(promptValue);

  const next = async () => {
    if (step === "ia") return onStep("comportamento");
    if (step === "comportamento") {
      const ok = await save({ system_prompt: promptValue.trim() || null, handoff_agent_id: handoffValue || null });
      if (ok) onStep("conhecimento");
      return;
    }
    onDone();
  };

  const canContinue =
    !saving &&
    (step !== "ia" || connected) &&
    (step !== "comportamento" || (!!promptValue.trim() && blanks.length === 0));

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col py-4 sm:py-8">
      <div className="mb-8 flex items-center justify-center gap-2" aria-label={`Passo ${index + 1} de ${AGENT_STEPS.length}`}>
        {AGENT_STEPS.map((s, i) => (
          <span
            key={s}
            className={cn(
              "h-1.5 rounded-full transition-all",
              i === index ? "w-8 bg-primary" : i < index ? "w-4 bg-primary/50" : "w-4 bg-muted"
            )}
          />
        ))}
      </div>

      <div className="flex flex-col items-center gap-4 text-center">
        <AgentAvatar size={AVATAR_HERO_SIZE} state={saving ? "working" : "idle"} />
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{TITLES[step]}</h1>
        <p className="max-w-md text-muted-foreground">{SUBTITLES[step]}</p>
      </div>

      <div className="mt-8">
        {step === "ia" && (
          <AiConnect
            about={about || null}
            onDone={onConnectedOk}
            onConnected={() => {
              onStep("ia"); // stay here to see it connected
              void reload();
            }}
          />
        )}

        {step === "comportamento" && (
          <div className="flex flex-col gap-5 text-left">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="aglabs-agent-prompt">Contexto do negócio e instruções</Label>
              {offerTemplates && (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Começar por um modelo">
                  {PROMPT_TEMPLATES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={chosenTemplate?.id === t.id}
                      onClick={() => setPrompt(fillTemplate(t, about))}
                      className={cn(
                        "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                        chosenTemplate?.id === t.id
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                      )}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              )}
              <Textarea
                id="aglabs-agent-prompt"
                autoFocus
                rows={7}
                className="min-h-40"
                maxLength={8000}
                value={promptValue}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={
                  "Ex.: Somos a Barbearia do Zé, em Rio Verde. Atendemos de terça a sábado, das 9h às 19h. " +
                  "Fale de um jeito simpático e direto. Para agendar, peça o dia e o horário."
                }
              />
              {blanks.length > 0 && <BlanksHint blanks={blanks} />}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Quando eu não souber responder, passo para</Label>
              <HandoffSelect value={handoffValue} onChange={setHandoff} members={members} />
            </div>
          </div>
        )}

        {step === "conhecimento" && (
          <div className={KNOWLEDGE_LEAN}>
            <AiKnowledgeCard accountId={accountId} canEdit hasEmbeddingsKey={config?.has_embeddings_key === true} />
          </div>
        )}
      </div>

      <div className="mt-10 flex items-center justify-between gap-3">
        {index > 0 ? (
          <Button variant="ghost" onClick={() => onStep(AGENT_STEPS[index - 1])} disabled={saving}>
            <ArrowLeft className="size-4" /> Voltar
          </Button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          {step === "conhecimento" && (
            <Button variant="ghost" onClick={onDone} disabled={saving}>
              Pular
            </Button>
          )}
          <Button onClick={next} disabled={!canContinue} size="lg">
            {saving && <Loader2 className="size-4 animate-spin" />}
            {step === "conhecimento" ? "Concluir" : "Continuar"}
            {step !== "conhecimento" && !saving && <ArrowRight className="size-4" />}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** The [brackets] still to fill; the agent would repeat them to customers. */
export function BlanksHint({ blanks }: { blanks: string[] }) {
  const shown = blanks.slice(0, 3).join(", ");
  return (
    <p role="status" className="text-xs text-muted-foreground">
      Troque os trechos entre colchetes: {shown}
      {blanks.length > 3 ? "…" : ""}
    </p>
  );
}
