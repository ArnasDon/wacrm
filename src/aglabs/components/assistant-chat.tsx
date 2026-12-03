"use client";

// AG LABS: the assistant conversation panel (#38): messages, compact
// action cards (confirm, dismiss, undo, review) and the request box.
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  ArrowRightLeft,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FileText,
  GitBranch,
  Loader2,
  MessageCircle,
  MessageSquareText,
  NotebookPen,
  Plus,
  RotateCcw,
  Square,
  Undo2,
  Workflow,
  X,
  UserPlus,
  UserPen,
  BadgeDollarSign,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAssistant } from "@/aglabs/assistant/context";
import { useAssistantChat, useAssistantDraft, type ChatAction, type ChatMessage } from "@/aglabs/assistant/chat";
import { AUTONOMOUS_KINDS, type AssistantAction, type AutomationStep, type AutomationTrigger } from "@/aglabs/assistant/protocol";
import { AssistantAvatar, AVATAR_HERO_SIZE } from "./assistant-avatar";
import { SalesBriefing } from "./sales-briefing";
import { TOM_IDEAS } from "@/aglabs/tom-ideas";

// The first three of Tom's ideas, as chips.
const SUGGESTIONS = TOM_IDEAS.slice(0, 3);
/** Within this distance of the bottom the list follows new messages. */
const STICK_PX = 120;

export function lastUserMessageId(messages: readonly { id: string; role: string }[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "user") return messages[i].id;
  return undefined;
}

/** Whether new content scrolls the list to the end. */
export function followScroll(atBottom: boolean, lastUserId: string | undefined, seenUserId: string | undefined): boolean {
  return atBottom || (lastUserId !== undefined && lastUserId !== seenUserId);
}

export function AssistantChat({
  onNavigate,
  variant = "panel",
}: {
  onNavigate?: () => void;
  /** "page": the full assistant screen, with a larger welcome. */
  variant?: "panel" | "page";
}) {
  const { profile } = useAssistant();
  const { messages, ready, busy, send, stop, retry, reset } = useAssistantChat();
  const draft = useAssistantDraft();
  const [text, setText] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stickRef = useRef(true);
  const [away, setAway] = useState(false);

  const toBottom = (smooth: boolean) => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  };

  // Follow new content only when the person is already at the bottom. A
  // newly sent request scrolls down once; the chunks of the answer that
  // follow respect whoever scrolled up to read the history.
  const lastUserId = lastUserMessageId(messages);
  const seenUserRef = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (followScroll(stickRef.current, lastUserId, seenUserRef.current)) {
      stickRef.current = true;
      toBottom(false);
    }
    seenUserRef.current = lastUserId;
  }, [messages, busy, draft, lastUserId]);

  // The box grows with the text, up to a limit.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [text]);

  const submit = () => {
    const value = text.trim();
    if (!value || busy) return;
    setText("");
    stickRef.current = true;
    void send(value);
  };

  const ask = (prompt: string) => {
    stickRef.current = true;
    void send(prompt);
  };

  const chips = (
    <div className={cn("flex flex-wrap gap-2", variant === "page" && "justify-center")}>
      {SUGGESTIONS.map(({ title, prompt, icon: Icon }) => (
        <button
          key={title}
          type="button"
          onClick={() => ask(prompt)}
          className="flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-muted"
        >
          <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
          {title}
        </button>
      ))}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={listRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            const near = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX;
            stickRef.current = near;
            setAway(!near);
          }}
          className="aglabs-scroll min-h-0 flex-1 space-y-5 overflow-y-auto px-1 py-3"
          aria-live="polite"
          aria-busy={busy}
        >
          {ready && messages.length === 0 && variant === "page" && (
            <div className="flex flex-col items-center gap-3 pt-[8vh] text-center">
              <AssistantAvatar size={AVATAR_HERO_SIZE} decorative />
              <div className="space-y-0.5">
                <p className="text-lg font-semibold text-foreground">Oi, eu sou {profile.name}.</p>
                <p className="text-sm text-muted-foreground">
                  Tiro dúvidas, salvo contatos, abro negócios e preparo respostas e automações.
                </p>
              </div>
              {chips}
              <SalesBriefing className="mt-3 w-full" />
            </div>
          )}
          {ready && messages.length === 0 && variant === "panel" && (
            <div className="flex flex-col gap-3 py-4 text-sm text-muted-foreground">
              <p>
                Oi! Posso tirar dúvidas do CRM, olhar seus números e preparar respostas, menus e automações. Mensagens e
                automações só valem depois do seu clique.
              </p>
              {chips}
            </div>
          )}
          {messages.map((m, i) => (
            <Message
              key={m.id}
              message={m}
              onNavigate={onNavigate}
              onRetry={i === messages.length - 1 && m.error && !busy ? retry : undefined}
            />
          ))}
          {busy &&
            (draft ? (
              // aria-busy on the list keeps screen readers from reading
              // every piece; the whole answer is read once it is done.
              <Rich text={tidyDraft(draft)} />
            ) : (
              <Thinking name={profile.name} />
            ))}
        </div>
        {away && messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              stickRef.current = true;
              setAway(false);
              toBottom(true);
            }}
            aria-label="Ir para o fim da conversa"
            className="absolute bottom-2 left-1/2 flex size-8 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-sm hover:text-foreground"
          >
            <ArrowDown className="size-4" />
          </button>
        )}
      </div>

      <div className="mt-2 rounded-2xl border border-border bg-background p-2 shadow-xs transition-shadow focus-within:ring-2 focus-within:ring-ring/30">
        <textarea
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          rows={1}
          maxLength={4000}
          placeholder={`Peça para ${profile.name}…`}
          aria-label={`Mensagem para ${profile.name}`}
          className="block max-h-[180px] min-h-10 w-full resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground"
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
          {busy ? (
            <Button size="icon" variant="secondary" className="size-8 rounded-full" onClick={stop} aria-label="Parar">
              <Square className="size-3 fill-current" />
            </Button>
          ) : (
            <Button size="icon" className="size-8 rounded-full" onClick={submit} disabled={!text.trim()} aria-label="Enviar">
              <ArrowUp className="size-4" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** A reply still being written: a bold opened but not yet closed would
 *  show its asterisks until the closing pair arrives. */
export function tidyDraft(text: string): string {
  const marks = text.split("**").length - 1;
  if (marks % 2 === 0) return text;
  const cut = text.lastIndexOf("**");
  return text.slice(0, cut) + text.slice(cut + 2);
}

function Thinking({ name }: { name: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
      <AssistantAvatar size={22} state="thinking" decorative />
      <span>{name} está pensando</span>
      <span className="flex gap-0.5" aria-hidden="true">
        {[0, 150, 300].map((d) => (
          <span
            key={d}
            className="size-1 animate-bounce rounded-full bg-muted-foreground/70 motion-reduce:animate-none"
            style={{ animationDelay: `${d}ms` }}
          />
        ))}
      </span>
    </div>
  );
}

function Message({
  message,
  onNavigate,
  onRetry,
}: {
  message: ChatMessage;
  onNavigate?: () => void;
  onRetry?: () => void;
}) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm whitespace-pre-wrap text-primary-foreground">
          {message.content}
        </p>
      </div>
    );
  }
  return (
    <div className="group/msg flex flex-col gap-2">
      {message.content && <Rich text={message.content} muted={message.error} />}
      {message.actions?.map((a, i) => (
        <ActionCard key={a.id ?? i} messageId={message.id} index={i} item={a} onNavigate={onNavigate} />
      ))}
      <div className="flex h-6 items-center gap-1">
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <RotateCcw className="size-3" /> Tentar de novo
          </button>
        ) : (
          !message.error && message.content && <CopyButton text={message.content} />
        )}
      </div>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text.replace(/\*\*/g, ""));
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          toast.error("Não consegui copiar.");
        }
      }}
      aria-label="Copiar resposta"
      className="rounded-md p-1 text-muted-foreground opacity-0 transition-opacity group-hover/msg:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
    </button>
  );
}

/** Plain text with bullet and numbered lists, **bold**, `code` and links
 *  inside the app ([texto](/caminho)). */
function Rich({ text, muted }: { text: string; muted?: boolean }) {
  type Block = { kind: "p" | "ul" | "ol" | "h"; lines: string[] };
  const blocks: Block[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      blocks.push({ kind: "p", lines: [] });
      continue;
    }
    let kind: Block["kind"] = "p";
    let clean = line;
    if (/^\s*[-•*]\s+/.test(line)) {
      kind = "ul";
      clean = line.replace(/^\s*[-•*]\s+/, "");
    } else if (/^\s*\d+[.)]\s+/.test(line)) {
      kind = "ol";
      clean = line.replace(/^\s*\d+[.)]\s+/, "");
    } else if (/^#{1,4}\s+/.test(line)) {
      kind = "h";
      clean = line.replace(/^#{1,4}\s+/, "");
    }
    const prev = blocks[blocks.length - 1];
    if (prev && prev.kind === kind && kind !== "h" && prev.lines.length) prev.lines.push(clean);
    else blocks.push({ kind, lines: [clean] });
  }
  return (
    <div className={cn("space-y-2 text-sm leading-relaxed", muted ? "text-muted-foreground" : "text-foreground")}>
      {blocks
        .filter((b) => b.lines.length)
        .map((b, i) => {
          if (b.kind === "ul" || b.kind === "ol") {
            const List = b.kind === "ul" ? "ul" : "ol";
            return (
              <List key={i} className={cn("space-y-1 pl-5", b.kind === "ul" ? "list-disc" : "list-decimal")}>
                {b.lines.map((l, j) => (
                  <li key={j} className="pl-0.5 marker:text-muted-foreground">
                    <Inline text={l} />
                  </li>
                ))}
              </List>
            );
          }
          if (b.kind === "h") {
            return (
              <p key={i} className="pt-1 font-semibold">
                <Inline text={b.lines[0]} />
              </p>
            );
          }
          return (
            <p key={i} className="whitespace-pre-wrap">
              {b.lines.map((l, j) => (
                <Fragment key={j}>
                  {j > 0 && "\n"}
                  <Inline text={l} />
                </Fragment>
              ))}
            </p>
          );
        })}
    </div>
  );
}

function Inline({ text }: { text: string }): ReactNode {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(\/[^)\s]*\))/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2)
      return (
        <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
          {part.slice(1, -1)}
        </code>
      );
    const link = /^\[([^\]]+)\]\((\/[^)\s]*)\)$/.exec(part);
    if (link && !link[2].startsWith("//"))
      return (
        <Link key={i} href={link[2]} className="font-medium text-primary hover:underline">
          {link[1]}
        </Link>
      );
    return part;
  });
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

type CardKind = Exclude<AssistantAction["kind"], "open">;

const CARD_TEXT: Record<CardKind, { kind: string; label: string; note: string; doneLabel: string; review: string }> = {
  quick_reply: { kind: "Resposta rápida", label: "Salvar", note: "Para toda a equipe", doneLabel: "Salva", review: "Ver respostas" },
  automation: { kind: "Automação", label: "Criar desligada", note: "Só roda depois que você ativar", doneLabel: "Criada desligada", review: "Revisar" },
  template: { kind: "Modelo", label: "Copiar e abrir Modelos", note: "Cole em Novo modelo e confira", doneLabel: "Copiado", review: "Abrir" },
  message_draft: { kind: "Mensagem", label: "Copiar e abrir conversa", note: "Eu não envio: você revisa e envia", doneLabel: "Copiada", review: "Abrir conversa" },
  note: { kind: "Nota", label: "Salvar na ficha", note: "Visível para a equipe", doneLabel: "Salva", review: "Ver" },
  flow: { kind: "Fluxo", label: "Salvar rascunho", note: "Fica desligado até você ativar", doneLabel: "Rascunho salvo", review: "Revisar" },
  stage: { kind: "Funil", label: "Mover", note: "Dá para desfazer", doneLabel: "Movido", review: "Ver funil" },
  contact: { kind: "Contato novo", label: "Salvar", note: "Dá para desfazer", doneLabel: "Salvo", review: "Ver contatos" },
  contact_edit: { kind: "Contato", label: "Atualizar", note: "Dá para desfazer", doneLabel: "Atualizado", review: "Ver" },
  tag: { kind: "Tag", label: "Salvar tag", note: "Reusa o nome existente", doneLabel: "Disponível", review: "Ver tags" },
  send: { kind: "WhatsApp", label: "Enviar mensagem", note: "Envio sem desfazer", doneLabel: "Enviada", review: "Ver conversa" },
  deal_close: { kind: "Resultado", label: "Confirmar resultado", note: "Dá para reabrir se nada mudou", doneLabel: "Atualizado", review: "Ver funil" },
  deal: { kind: "Negócio novo", label: "Abrir", note: "Dá para desfazer", doneLabel: "Aberto", review: "Ver funil" },
};

const CARD_ICON: Record<CardKind, typeof Workflow> = {
  quick_reply: MessageSquareText,
  automation: Workflow,
  template: FileText,
  message_draft: MessageCircle,
  note: NotebookPen,
  flow: GitBranch,
  stage: ArrowRightLeft,
  contact: UserPlus,
  contact_edit: UserPen,
  deal: BadgeDollarSign,
  tag: FileText,
  send: MessageCircle,
  deal_close: BadgeDollarSign,
};

function cardTitle(action: Exclude<AssistantAction, { kind: "open" }>): string {
  switch (action.kind) {
    case "quick_reply":
      return action.title;
    case "template":
      return action.name;
    case "message_draft":
    case "send":
    case "note":
      return action.contactName;
    case "stage":
    case "contact":
      return action.kind === "stage" ? action.dealTitle : action.name;
    case "contact_edit":
      return action.contactName;
    case "deal":
      return action.title;
    case "deal_close":
      return action.dealTitle;
    case "tag":
    case "flow":
    case "automation":
      return action.name;
  }
}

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
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { action, status } = item;

  if (action.kind === "open") {
    return (
      <Link
        href={action.href}
        onClick={onNavigate}
        className="flex w-fit items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
      >
        {action.label} <ArrowRight className="size-3.5 text-muted-foreground" />
      </Link>
    );
  }

  // Templates are saved only in the existing editor, which says when the
  // template goes to Meta for approval. The chat never does that.
  const viaEditor = action.kind === "template";
  const text = CARD_TEXT[action.kind];
  const Icon = CARD_ICON[action.kind];
  const undoable = AUTONOMOUS_KINDS.has(action.kind) || action.kind === "deal_close";
  const settled = status === "done" || status === "dismissed" || status === "undone";
  // Settled cards fold to one line; the content opens on demand.
  const showBody = !settled || open;
  const kindLabel =
    action.kind === "template" ? `${text.kind} · ${action.category === "Marketing" ? "Marketing" : "Utilidade"}` : text.kind;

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

  const footer = (
    <>
      {status === "done" ? (
        <>
          <span className="flex items-center gap-1 px-1 text-xs font-medium text-status-good">
            <Check className="size-3.5" /> {item.auto ? `${text.doneLabel} por ${profile.name}` : text.doneLabel}
          </span>
          {undoable && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              disabled={undoing}
              onClick={() => {
                setUndoing(true);
                void undo(messageId, index).finally(() => setUndoing(false));
              }}
            >
              {undoing ? <Loader2 className="size-3.5 animate-spin" /> : <Undo2 className="size-3.5" />} Desfazer
            </Button>
          )}
          {item.href && (
            <Link
              href={item.href}
              onClick={onNavigate}
              className="ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary/5"
            >
              {text.review} <ArrowRight className="size-3.5" />
            </Link>
          )}
        </>
      ) : status === "dismissed" ? (
        <span className="px-1 text-xs text-muted-foreground">Descartado</span>
      ) : status === "undone" ? (
        <span className="px-1 text-xs text-muted-foreground">Desfeito</span>
      ) : status === "running" && item.auto ? (
        <span className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Aplicando…
        </span>
      ) : (
        <>
          <Button size="sm" className="h-7 px-2.5 text-xs" onClick={() => void run()} disabled={status === "running"}>
            {status === "running" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : viaEditor ? (
              <ExternalLink className="size-3.5" />
            ) : (
              <Check className="size-3.5" />
            )}
            {text.label}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-muted-foreground"
            onClick={() => dismiss(messageId, index)}
            disabled={status === "running"}
          >
            <X className="size-3.5" /> Descartar
          </Button>
          <span className="ml-auto truncate px-1 text-[11px] text-muted-foreground">{text.note}</span>
        </>
      )}
    </>
  );

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border text-sm transition-colors",
        status === "dismissed" || status === "undone" ? "border-dashed border-border bg-transparent" : "border-border bg-card"
      )}
    >
      <button
        type="button"
        onClick={() => settled && setOpen((v) => !v)}
        aria-expanded={settled ? open : undefined}
        className={cn("flex w-full items-center gap-2.5 px-3 py-2 text-left", settled ? "cursor-pointer hover:bg-muted/40" : "cursor-default")}
        tabIndex={settled ? 0 : -1}
      >
        <span
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-md",
            status === "dismissed" || status === "undone" ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary"
          )}
        >
          <Icon className="size-3.5" />
        </span>
        <span className={cn("min-w-0 flex-1 truncate font-medium", (status === "dismissed" || status === "undone") && "text-muted-foreground line-through decoration-muted-foreground/40")}>
          {cardTitle(action)}
        </span>
        <span className={cn("shrink-0 text-[11px] text-muted-foreground", settled && !open && "hidden sm:inline")}>
          {kindLabel}
        </span>
        {settled && (
          <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
        )}
      </button>

      {settled && !open && (
        <div className="-mt-1 flex flex-wrap items-center gap-1.5 pr-2 pb-1.5 pl-10">{footer}</div>
      )}

      {showBody && (
        <div className="px-3 pb-2.5">
          <CardBody action={action} />
        </div>
      )}

      {!settled || open ? (
        <div className={cn("flex min-h-9 flex-wrap items-center gap-1.5 border-t border-border/70 px-2 py-1.5", !settled && "bg-muted/30")}>
          {footer}
        </div>
      ) : null}
    </div>
  );
}

/** Long texts start folded at four lines. */
function Clamp({ text, className }: { text: string; className?: string }) {
  const [all, setAll] = useState(false);
  const long = text.length > 240 || text.split("\n").length > 4;
  return (
    <div className={className}>
      <p className={cn("whitespace-pre-wrap", long && !all && "line-clamp-4")}>{text}</p>
      {long && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-0.5 text-xs font-medium text-primary hover:underline">
          {all ? "Ver menos" : "Ver tudo"}
        </button>
      )}
    </div>
  );
}

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/** +5564999991234 → +55 64 99999-1234; other countries stay as digits. */
function formatPhone(phone: string): string {
  const m = /^\+55(\d{2})(\d{4,5})(\d{4})$/.exec(phone);
  return m ? `+55 ${m[1]} ${m[2]}-${m[3]}` : phone;
}

/** Label/value lines; empty values are left out. */
function ContactFields({ rows }: { rows: [string, string][] }) {
  const shown = rows.filter(([, v]) => v);
  if (!shown.length) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px]">
      {shown.map(([k, v]) => (
        <Fragment key={k}>
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0 truncate text-foreground">{v}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** What the customer would see, as a chat bubble. */
function Bubble({ children }: { children: ReactNode }) {
  return <div className="w-fit max-w-full rounded-xl rounded-tl-sm bg-muted px-3 py-2 text-[13px] text-foreground">{children}</div>;
}

function CardBody({ action }: { action: Exclude<AssistantAction, { kind: "open" }> }) {
  switch (action.kind) {
    case "tag":
      return <p className="text-xs text-muted-foreground">Se a tag já existe, ela será reaproveitada.</p>;
    case "send":
      return <div className="space-y-2"><p className="text-xs text-muted-foreground">Para {action.contactName} · {formatPhone(action.phone)}</p><Clamp text={action.text} /></div>;
    case "deal_close":
      return <p className="text-sm">Marcar como <strong>{action.status === "won" ? "ganho" : "perdido"}</strong>.</p>;
    case "quick_reply":
    case "message_draft":
      return (
        <Bubble>
          <Clamp text={action.text} />
        </Bubble>
      );
    case "template":
      return (
        <div className="space-y-1">
          <Bubble>
            <Clamp text={action.body} />
          </Bubble>
          {action.samples.length > 0 && <p className="text-xs text-muted-foreground">Exemplo: {action.samples.join(", ")}</p>}
        </div>
      );
    case "note":
      return <Clamp text={action.text} className="text-[13px] text-muted-foreground" />;
    case "stage":
      return (
        <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
          <ArrowRight className="size-3.5" /> Para a etapa <span className="font-medium text-foreground">{action.stageName}</span>
        </p>
      );
    case "contact":
      return (
        <ContactFields
          rows={[
            ["Telefone", formatPhone(action.phone)],
            ["E-mail", action.email],
            ["Tags", action.tags.join(", ")],
          ]}
        />
      );
    case "contact_edit":
      return (
        <ContactFields
          rows={[
            ["Nome", action.name],
            ["E-mail", action.email],
            ["Tags", action.tags.length ? `+ ${action.tags.join(", ")}` : ""],
          ]}
        />
      );
    case "deal":
      return (
        <ContactFields
          rows={[
            ["Contato", action.contactName],
            ["Valor", action.value ? BRL.format(action.value) : ""],
            ["Etapa", action.stageName],
          ]}
        />
      );
    case "flow":
      return (
        <div className="space-y-2">
          <Bubble>
            <Clamp text={action.greeting} />
            <div className="mt-2 flex flex-wrap gap-1">
              {action.options.map((o) => (
                <span key={o.label} className="rounded-md border border-border bg-background px-2 py-0.5 text-xs font-medium text-primary">
                  {o.label}
                </span>
              ))}
            </div>
          </Bubble>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {action.options.map((o) => (
              <li key={o.label} className="flex gap-1.5">
                <span className="shrink-0 font-medium text-foreground">{o.label}</span>
                <span className="min-w-0 flex-1 truncate" title={o.reply}>
                  {o.reply}
                </span>
                <span className="shrink-0">{o.destination === "handoff" ? "→ equipe" : "→ encerra"}</span>
              </li>
            ))}
          </ul>
        </div>
      );
    case "automation":
      return (
        <div className="space-y-1.5 text-[13px] text-muted-foreground">
          {action.description && <p>{action.description}</p>}
          <ol className="space-y-1 border-l border-border pl-3">
            <li>
              <span className="font-medium text-foreground">{TRIGGER_LABEL[action.trigger.type]}</span>
              {action.trigger.type === "keyword_match" && `: ${action.trigger.keywords.join(", ")}`}
            </li>
            {action.steps.map((s, i) => (
              <li key={i}>{stepLabel(s)}</li>
            ))}
          </ol>
        </div>
      );
  }
}
