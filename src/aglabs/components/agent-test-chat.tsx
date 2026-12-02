"use client";

// AG LABS: try the customer-service agent as a customer would, Rakazo
// style: one centered column, nothing sent on WhatsApp. Same path as the
// live auto-reply (upstream /api/ai/playground: knowledge base, prompt and
// provider); the transcript lives only in this screen.
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowUp, Loader2, Plus, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AgentAvatar, AVATAR_HERO_SIZE } from "./assistant-avatar";

export interface TestTurn {
  role: "user" | "assistant";
  content: string;
  handoff?: boolean;
}

const SUGGESTIONS = ["Qual o horário de atendimento?", "Quanto custa?", "Quero falar com uma pessoa"];

export function AgentTestChat({
  turns,
  setTurns,
  busy,
  setBusy,
  handoffLabel,
  onTeach,
  autoReply,
}: {
  turns: TestTurn[];
  setTurns: (turns: TestTurn[]) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  handoffLabel: string;
  /** Opens the instructions, so a handoff that should not happen gets taught. */
  onTeach?: () => void;
  autoReply: boolean;
}) {
  const [text, setText] = useState("");
  const scroll = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: "smooth" });
  }, [turns, busy]);

  const send = async (raw: string) => {
    const content = raw.trim();
    if (!content || busy) return;
    const before = turns;
    const next: TestTurn[] = [...turns, { role: "user", content }];
    setTurns(next);
    setText("");
    setBusy(true);
    try {
      const res = await fetch("/api/ai/playground", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next.map(({ role, content: c }) => ({ role, content: c })) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.code === "ai_not_configured" ? "Conecte a IA primeiro." : data?.error || "O agente não respondeu.");
        setTurns(before);
        setText(content);
        return;
      }
      const reply = typeof data.reply === "string" ? data.reply.trim() : "";
      setTurns([...next, { role: "assistant", content: reply, handoff: Boolean(data.handoff) }]);
    } catch {
      toast.error("Sem conexão com o servidor. Tente de novo.");
      setTurns(before);
      setText(content);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scroll} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-1 py-2 aglabs-scroll">
        {turns.length === 0 && (
          <div className="flex flex-col items-center gap-3 pt-[8vh] text-center">
            <AgentAvatar size={AVATAR_HERO_SIZE} />
            <div className="space-y-0.5">
              <p className="text-lg font-semibold text-foreground">Oi! Me teste como se fosse um cliente.</p>
              <p className="max-w-md text-sm text-muted-foreground">
                Respondo como no WhatsApp, mas nada daqui é enviado.
                {!autoReply && " Quando gostar das respostas, ligue Responder sozinho."}
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => send(s)}
                  className="rounded-full border border-border px-3 py-1.5 text-xs text-foreground hover:bg-muted"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((t, i) =>
          t.role === "user" ? (
            <div key={i} className="flex items-end justify-end gap-2">
              <p className="max-w-[80%] rounded-2xl rounded-br-md bg-primary px-3 py-2 text-sm whitespace-pre-wrap text-primary-foreground">
                {t.content}
              </p>
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <UserRound className="size-3.5" />
              </span>
            </div>
          ) : (
            <div key={i} className="flex items-end gap-2">
              <AgentAvatar size={28} decorative />
              <div className="flex max-w-[80%] flex-col gap-1">
                {t.content && (
                  <p className="rounded-2xl rounded-bl-md bg-muted px-3 py-2 text-sm whitespace-pre-wrap text-foreground">{t.content}</p>
                )}
                {t.handoff && (
                  <p className="text-xs text-muted-foreground">
                    Aqui eu passaria a conversa para {handoffLabel}
                    {onTeach ? (
                      <>
                        . Deveria saber responder?{" "}
                        <button type="button" onClick={onTeach} className="font-medium text-primary hover:underline">
                          Ensine nas instruções
                        </button>
                      </>
                    ) : (
                      "."
                    )}
                  </p>
                )}
              </div>
            </div>
          )
        )}

        {busy && (
          <div className="flex items-end gap-2">
            <AgentAvatar size={28} state="thinking" decorative />
            <span className="flex items-center gap-1.5 rounded-2xl rounded-bl-md bg-muted px-3 py-2 text-sm text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Escrevendo…
            </span>
          </div>
        )}
      </div>

      <div className="mt-2 rounded-2xl border border-border bg-background p-2 focus-within:ring-2 focus-within:ring-ring/30">
        <textarea
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(text);
            }
          }}
          placeholder="Escreva como um cliente…"
          aria-label="Mensagem de teste"
          className="w-full resize-none bg-transparent px-2 py-1 text-sm outline-none placeholder:text-muted-foreground"
        />
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setTurns([])}
            disabled={busy || turns.length === 0}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted disabled:opacity-40"
          >
            <Plus className="size-3.5" /> Nova conversa
          </button>
          <Button size="icon" className="size-8 rounded-full" onClick={() => send(text)} disabled={busy || !text.trim()} aria-label="Enviar">
            <ArrowUp className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
