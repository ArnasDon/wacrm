"use client";

// AG LABS: the assistant conversation panel (#38): messages, draft
// cards with Confirmar / Descartar, and the request box.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import Link from "next/link";
import { ArrowRightLeft, ArrowUp, Check, ExternalLink, FileText, Loader2, MessageCircle, MessageSquareText, NotebookPen, Plus, GitBranch, Undo2, Workflow, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAssistant } from "@/aglabs/assistant/context";
import { useAssistantChat, type ChatAction, type ChatMessage } from "@/aglabs/assistant/chat";
import type { AssistantAction, AutomationStep, AutomationTrigger } from "@/aglabs/assistant/protocol";
import { AssistantAvatar, AVATAR_HERO_SIZE } from "./assistant-avatar";
import { SalesBriefing } from "./sales-briefing";
import { TOM_IDEAS } from "@/aglabs/tom-ideas";

// The first three of Tom's ideas, as chips.
const SUGGESTIONS = TOM_IDEAS.slice(0, 3);

export function AssistantChat({
  onNavigate,
  variant = "panel",
}: {
  onNavigate?: () => void;
  /** "page": the full assistant screen, with a larger welcome. */
  variant?: "panel" | "page";
}) {
  const { profile } = useAssistant();
  const { messages, busy, send, reset } = useAssistantChat();
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, busy]);

  const submit = () => {
    const value = text.trim();
    if (!value || busy) return;
    setText("");
    void send(value);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-1 py-2 aglabs-scroll">
        {messages.length === 0 && variant === "page" && (
          <div className="flex flex-col items-center gap-3 pt-[8vh] text-center">
            <AssistantAvatar size={AVATAR_HERO_SIZE} decorative />
            <div className="space-y-0.5">
              <p className="text-lg font-semibold text-foreground">Oi, eu sou {profile.name}.</p>
              <p className="text-sm text-muted-foreground">
                Tiro dúvidas do CRM, olho seus números e preparo respostas, modelos e automações.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {SUGGESTIONS.map(({ title, prompt }) => (
                <button
                  key={title}
                  type="button"
                  onClick={() => void send(prompt)}
                  className="rounded-full border border-border px-3 py-1.5 text-xs text-foreground hover:bg-muted"
                >
                  {title}
                </button>
              ))}
            </div>
            <SalesBriefing className="mt-3 w-full" />
          </div>
        )}
        {messages.length === 0 && variant === "panel" && (
          <div className="flex flex-col gap-3 py-4 text-sm text-muted-foreground">
            <p>
              Oi! Posso tirar dúvidas sobre o CRM, olhar seus números e preparar respostas rápidas, modelos e
              automações. Nada é salvo sem você clicar.
            </p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTIONS.map(({ title, prompt }) => (
                <button
                  key={title}
                  type="button"
                  onClick={() => void send(prompt)}
                  className="rounded-full border border-border px-3 py-1.5 text-xs text-foreground hover:bg-muted"
                >
                  {title}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <Message key={m.id} message={m} onNavigate={onNavigate} />
        ))}
        {busy && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <AssistantAvatar size={22} state="thinking" decorative />
            {profile.name} está pensando…
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="mt-2 rounded-2xl border border-border bg-background p-2 focus-within:ring-2 focus-within:ring-ring/30">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          rows={2}
          maxLength={4000}
          placeholder={`Peça para ${profile.name}…`}
          aria-label={`Mensagem para ${profile.name}`}
          className="w-full resize-none bg-transparent px-2 py-1 text-sm outline-none placeholder:text-muted-foreground"
        />
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={reset}
            disabled={busy || messages.length === 0}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted disabled:opacity-40"
          >
            <Plus className="size-3.5" /> Nova conversa
          </button>
          <Button size="icon" className="size-8 rounded-full" onClick={submit} disabled={busy || !text.trim()} aria-label="Enviar">
            <ArrowUp className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function Message({ message, onNavigate }: { message: ChatMessage; onNavigate?: () => void }) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary px-3 py-2 text-sm text-primary-foreground">
          {message.content}
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <Rich text={message.content} muted={message.error} />
      {message.actions?.map((a, i) => (
        <ActionCard key={i} messageId={message.id} index={i} item={a} onNavigate={onNavigate} />
      ))}
    </div>
  );
}

/** Plain text with "- " bullet lines and **bold**. */
function Rich({ text, muted }: { text: string; muted?: boolean }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const isItem = /^\s*[-•*]\s+/.test(line);
    const last = blocks[blocks.length - 1];
    if (!line.trim()) {
      blocks.push({ list: false, lines: [] });
      continue;
    }
    const clean = isItem ? line.replace(/^\s*[-•*]\s+/, "") : line;
    if (last && last.list === isItem && last.lines.length) last.lines.push(clean);
    else blocks.push({ list: isItem, lines: [clean] });
  }
  const bold = (s: string) =>
    s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part
    );
  return (
    <div className={cn("space-y-2 text-sm", muted ? "text-muted-foreground" : "text-foreground")}>
      {blocks
        .filter((b) => b.lines.length)
        .map((b, i) =>
          b.list ? (
            <ul key={i} className="list-disc space-y-1 pl-5">
              {b.lines.map((l, j) => (
                <li key={j}>{bold(l)}</li>
              ))}
            </ul>
          ) : (
            <p key={i} className="whitespace-pre-wrap">
              {bold(b.lines.join("\n"))}
            </p>
          )
        )}
    </div>
  );
}

const TRIGGER_LABEL: Record<AutomationTrigger["type"], string> = {
  keyword_match: "Quando a mensagem tiver",
  first_inbound_message: "Na primeira mensagem do contato",
  new_message_received: "A cada mensagem recebida",
  new_contact_created: "Quando um contato novo for criado",
};

const UNIT: Record<string, string> = { minutes: "min", hours: "h", days: "dia(s)" };

function stepLabel(s: AutomationStep): string {
  switch (s.type) {
    case "send_message":
      return `Enviar: “${s.text}”`;
    case "wait":
      return `Esperar ${s.amount} ${UNIT[s.unit]}`;
    case "close_conversation":
      return "Fechar a conversa";
  }
}

const CARD_TEXT: Record<Exclude<AssistantAction["kind"], "open">, { label: string; note: string; doneLabel: string }> = {
  quick_reply: { label: "Salvar resposta rápida", note: "Fica disponível para toda a equipe.", doneLabel: "Salvo" },
  automation: { label: "Criar desligada", note: "Não roda até você ativar no editor.", doneLabel: "Criada" },
  template: {
    label: "Copiar e abrir Modelos",
    note: "Modelos são salvos no editor. Copio o texto; lá você clica em Novo modelo, cola e confere nome, categoria e exemplos.",
    doneLabel: "Salvo",
  },
  message_draft: {
    label: "Copiar e abrir conversa",
    note: "Eu não envio nada. Você cola na conversa, ajusta se quiser e envia.",
    doneLabel: "Copiado",
  },
  note: { label: "Salvar na ficha", note: "Fica na ficha do contato, visível para a equipe.", doneLabel: "Salvo" },
  flow: { label: "Salvar rascunho", note: "Fica desligado até você revisar e ativar no editor.", doneLabel: "Salvo" },
  stage: { label: "Mover negócio", note: "Muda só a etapa no funil. Dá para desfazer.", doneLabel: "Movido" },
};

function ActionCard({
  messageId,
  index,
  item,
  onNavigate,
}: {
  messageId: string;
  index: number;
  item: ChatAction;
  onNavigate?: () => void;
}) {
  const { confirm, dismiss, undo } = useAssistantChat();
  const { profile } = useAssistant();
  const [undoing, setUndoing] = useState(false);
  const router = useRouter();
  const { action, status } = item;

  if (action.kind === "open") {
    return (
      <Link
        href={action.href}
        onClick={onNavigate}
        className="flex w-fit items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-muted"
      >
        <ExternalLink className="size-3.5" /> {action.label}
      </Link>
    );
  }

  // Templates are saved only in the existing editor, which says when the
  // template goes to Meta for approval. The chat never does that.
  const viaEditor = action.kind === "template";
  const { label, note, doneLabel } = CARD_TEXT[action.kind];
  const undoable = action.kind === "note" || action.kind === "stage";

  const run = async () => {
    if (viaEditor) return openEditor();
    const ok = await confirm(messageId, index);
    // A message draft is copied, then its conversation opens for review.
    if (ok && action.kind === "message_draft") {
      onNavigate?.();
      router.push(`/inbox?c=${action.conversationId}`);
    }
  };

  const openEditor = async () => {
    if (action.kind !== "template") return;
    try {
      await navigator.clipboard.writeText(action.body);
      toast.success("Texto copiado. Clique em Novo modelo e cole.");
    } catch {
      toast("Abra o editor e use o texto da proposta.");
    }
    onNavigate?.();
    router.push("/settings?tab=templates");
  };

  return (
    <div
      className={cn(
        "rounded-xl border p-3 text-sm",
        status === "dismissed" || status === "undone" ? "border-dashed border-border opacity-60" : "border-border bg-muted/40"
      )}
    >
      <CardBody action={action} />
      {status === "pending" && <p className="mt-2 text-xs text-muted-foreground">{note}</p>}
      <div className="mt-3 flex items-center gap-2">
        {status === "done" ? (
          <>
            <span className="flex items-center gap-1 text-xs font-medium text-status-good">
              <Check className="size-3.5" /> {item.auto ? `${doneLabel} por ${profile.name}` : doneLabel}
            </span>
            {undoable && (
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={undoing}
                onClick={() => {
                  setUndoing(true);
                  void undo(messageId, index).finally(() => setUndoing(false));
                }}
              >
                {undoing ? <Loader2 className="size-3.5 animate-spin" /> : <Undo2 className="size-3.5" />} Desfazer
              </Button>
            )}
            {item.href && (
              <Link href={item.href} onClick={onNavigate} className="ml-auto text-xs font-medium text-primary hover:underline">
                {action.kind === "message_draft" ? "Abrir conversa" : action.kind === "stage" ? "Ver funil" : "Revisar"}
              </Link>
            )}
          </>
        ) : status === "dismissed" ? (
          <span className="text-xs text-muted-foreground">Descartado</span>
        ) : status === "undone" ? (
          <span className="text-xs text-muted-foreground">Desfeito</span>
        ) : status === "running" && item.auto ? (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Aplicando…
          </span>
        ) : (
          <>
            <Button
              size="sm"
              onClick={() => void run()}
              disabled={status === "running"}
            >
              {status === "running" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : viaEditor ? (
                <ExternalLink className="size-3.5" />
              ) : (
                <Check className="size-3.5" />
              )}
              {label}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => dismiss(messageId, index)} disabled={status === "running"}>
              <X className="size-3.5" /> Descartar
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function CardBody({ action }: { action: Exclude<AssistantAction, { kind: "open" }> }) {
  switch (action.kind) {
    case "quick_reply":
      return (
        <>
          <Head icon={MessageSquareText} kind="Resposta rápida" title={action.title} />
          <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{action.text}</p>
        </>
      );
    case "template":
      return (
        <>
          <Head icon={FileText} kind={`Modelo de mensagem · ${action.category === "Marketing" ? "Marketing" : "Utilidade"}`} title={action.name} />
          <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{action.body}</p>
          {action.samples.length > 0 && (
            <p className="mt-1 text-xs text-muted-foreground">Exemplo: {action.samples.join(", ")}</p>
          )}
        </>
      );
    case "message_draft":
      return (
        <>
          <Head icon={MessageCircle} kind="Mensagem para o cliente" title={action.contactName} />
          <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{action.text}</p>
        </>
      );
    case "note":
      return (
        <>
          <Head icon={NotebookPen} kind="Nota na ficha do contato" title={action.contactName} />
          <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{action.text}</p>
        </>
      );
    case "stage":
      return (
        <>
          <Head icon={ArrowRightLeft} kind="Negócio no funil" title={action.dealTitle} />
          <p className="mt-2 text-muted-foreground">
            Mover para a etapa <span className="font-medium text-foreground">{action.stageName}</span>
          </p>
        </>
      );
    case "flow":
      return (
        <>
          <Head icon={GitBranch} kind="Fluxo · rascunho desligado" title={action.name} />
          <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{action.greeting}</p>
          <ul className="mt-2 space-y-1 text-muted-foreground">
            {action.options.map((o) => (
              <li key={o.label}>
                <span className="mr-1.5 inline-block rounded-md border border-border bg-background px-1.5 py-0.5 text-xs font-medium text-foreground">
                  {o.label}
                </span>
                {o.reply}
                <span className="text-xs"> · {o.destination === "handoff" ? "passa para a equipe" : "encerra"}</span>
              </li>
            ))}
          </ul>
        </>
      );
    case "automation":
      return (
        <>
          <Head icon={Workflow} kind="Automação · fica desligada até você ativar" title={action.name} />
          {action.description && <p className="mt-1 text-muted-foreground">{action.description}</p>}
          <ol className="mt-2 space-y-1 text-muted-foreground">
            <li>
              <span className="font-medium text-foreground">{TRIGGER_LABEL[action.trigger.type]}</span>
              {action.trigger.type === "keyword_match" && `: ${action.trigger.keywords.join(", ")}`}
            </li>
            {action.steps.map((s, i) => (
              <li key={i}>
                {i + 1}. {stepLabel(s)}
              </li>
            ))}
          </ol>
        </>
      );
  }
}

function Head({ icon: Icon, kind, title }: { icon: typeof Workflow; kind: string; title: string }) {
  return (
    <div className="flex items-start gap-2">
      <Icon className="mt-0.5 size-4 shrink-0 text-primary" />
      <div>
        <p className="text-xs text-muted-foreground">{kind}</p>
        <p className="font-medium text-foreground">{title}</p>
      </div>
    </div>
  );
}
