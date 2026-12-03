"use client";

// AG LABS: the assistant conversation (#38). One conversation per person
// and account, kept in this browser; "Nova conversa" starts over. Only
// the last turns go to the model. Proposed actions run only when the
// person confirms them, through the app's own API routes; with autonomy
// on (#47), internal cards (notes, stage moves, contacts, deals) run
// right away and can be undone.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { TOM_AI_PATH } from "@/aglabs/ai/setup-paths";
import { AI_CONNECTED_EVENT, isConnected, loadAiConfigState } from "@/aglabs/agent/ai-config-client";
import { AUTONOMOUS_KINDS, isOperatorAction, parseAction, type AssistantAction, type ChatTurn } from "./protocol";

export type ActionStatus = "pending" | "running" | "done" | "dismissed" | "undone";

export interface ChatAction {
  /** Stable id: applying the same card twice creates the item once. */
  id: string;
  action: AssistantAction;
  status: ActionStatus;
  /** When the card was proposed; repeats only look for items after it. */
  proposedAt: string;
  /** Where the created item can be reviewed. */
  href?: string;
  /** Applied by the assistant itself (autonomy), not by a click. */
  auto?: boolean;
  operator?: { id: string; expiry: number; auto: boolean; signature: string };
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  actions?: ChatAction[];
  error?: boolean;
  /** A user request's context (the conversation picked in the briefing),
   * kept so "Tentar de novo" asks with the same one. */
  focus?: { conversationId: string };
}

interface ChatContextValue {
  messages: ChatMessage[];
  /** False until this person's saved conversation was read. */
  ready: boolean;
  busy: boolean;
  /** Stops waiting for the answer in progress. */
  stop: () => void;
  /** Sends the last request again, replacing the failed answer. */
  retry: () => void;
  /** `focus`: a conversation the assistant should read before answering. */
  send: (text: string, opts?: { focus?: { conversationId: string } }) => Promise<void>;
  /** Resolves true when the card was applied. */
  confirm: (messageId: string, index: number) => Promise<boolean>;
  /** Reverts an applied note or stage move. */
  undo: (messageId: string, index: number) => Promise<void>;
  dismiss: (messageId: string, index: number) => void;
  reset: () => void;
}

const ChatContext = createContext<ChatContextValue | null>(null);
/** The reply being written right now (streamed), apart from the rest so
 *  only the message list re-renders while it grows. */
const DraftContext = createContext<string | null>(null);

const MAX_STORED = 60;
const TURNS_SENT = 16;

function newId(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/** What the model sees of its own earlier answer, cards included. */
function turnText(m: ChatMessage): string {
  if (m.role === "user" || !m.actions?.length) return m.content;
  const notes = m.actions.map(({ action, status }) => {
    const what =
      action.kind === "automation"
        ? `automação "${action.name}"`
        : action.kind === "template"
          ? `modelo "${action.name}"`
          : action.kind === "quick_reply"
            ? `resposta rápida "${action.title}"`
            : action.kind === "message_draft"
              ? `mensagem para ${action.contactName}`
              : action.kind === "note"
                ? `nota na ficha de ${action.contactName}`
                : action.kind === "flow"
                  ? `fluxo "${action.name}"`
                  : action.kind === "stage"
                    ? `negócio "${action.dealTitle}" para a etapa "${action.stageName}"`
                    : action.kind === "contact"
                      ? `contato novo ${action.name} (${action.phone})`
                      : action.kind === "contact_edit"
                        ? `ficha de ${action.contactName} atualizada`
                        : action.kind === "deal"
                          ? `negócio "${action.title}" para ${action.contactName}`
                          : action.kind === "tag" ? `tag "${action.name}"`
                          : action.kind === "send" ? `envio para ${action.contactName}`
                          : action.kind === "deal_close" ? `resultado do negócio "${action.dealTitle}"`
                          : `link ${action.href}`;
    const state =
      status === "done"
        ? "feito"
        : status === "undone"
          ? "desfeito pela pessoa"
          : status === "dismissed"
            ? "descartado"
            : "aguardando confirmação";
    return `[${what}: ${state}]`;
  });
  return `${m.content}\n${notes.join("\n")}`;
}

const CONNECT_LABEL = "Conectar a IA";
const CONNECT_HELP = "Para eu funcionar, um administrador precisa conectar a IA da empresa.";
const RECONNECT_HELP = "Não consegui ler a credencial salva. Um administrador precisa conectar a IA de novo.";
const TOM_CONNECT_ACTION = { kind: "open", href: TOM_AI_PATH, label: CONNECT_LABEL } as const;

/** True for the "connect the AI" notice the assistant gives while there is no AI. */
function isConnectHelp(m: ChatMessage): boolean {
  return m.role === "assistant" && m.error === true && (m.content === CONNECT_HELP || m.content === RECONNECT_HELP);
}

/**
 * The conversation without the "connect the AI" notices and the requests
 * they answered, which got no real answer. Once the AI is connected they
 * are noise; an emptied conversation shows the assistant's first screen.
 * The same array when there is nothing to drop.
 */
export function dropConnectHelp(messages: ChatMessage[]): ChatMessage[] {
  if (!messages.some(isConnectHelp)) return messages;
  const drop = new Set<number>();
  messages.forEach((m, i) => {
    if (!isConnectHelp(m)) return;
    drop.add(i);
    if (messages[i - 1]?.role === "user") drop.add(i - 1);
  });
  return messages.filter((_, i) => !drop.has(i));
}

const STATUSES = new Set<ActionStatus>(["pending", "running", "done", "dismissed", "undone"]);

function newActionId(): string {
  return crypto.randomUUID();
}

/** New cards from an answer of the assistant. */
export function newActions(actions: AssistantAction[]): ChatAction[] {
  const now = new Date().toISOString();
  return actions.map((action) => ({ id: newActionId(), action, status: "pending", proposedAt: now }));
}

/**
 * The conversation saved in this browser, validated with the same rules
 * as a fresh answer. Anything malformed is dropped instead of breaking
 * the panel. A card left "running" by a closed tab goes back to pending;
 * applying it again returns the item if it was already created.
 */
export function restoreMessages(raw: unknown, canConnect = true): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatMessage[] = [];
  for (const m of raw) {
    if (!m || typeof m !== "object") continue;
    const r = m as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.content !== "string") continue;
    if (r.role !== "user" && r.role !== "assistant") continue;
    let connecting = false;
    const actions = Array.isArray(r.actions)
      ? (r.actions as unknown[]).flatMap((a): ChatAction[] => {
          const x = a as Record<string, unknown> | null;
          const prior = x?.action as { kind?: unknown; href?: unknown; label?: unknown } | undefined;
          const needsConnection = r.error === true && r.role === "assistant" && prior?.kind === "open" &&
            prior.label === CONNECT_LABEL && (prior.href === "/agente" || prior.href === TOM_AI_PATH);
          if (needsConnection) connecting = true;
          if (needsConnection && !canConnect) return [];
          const action = needsConnection ? TOM_CONNECT_ACTION : parseAction(x?.action);
          if (!x || !action) return [];
          const status = STATUSES.has(x.status as ActionStatus) ? (x.status as ActionStatus) : "pending";
          const href = typeof x.href === "string" && x.href.startsWith("/") && !x.href.startsWith("//") ? x.href : undefined;
          return [
            {
              id: typeof x.id === "string" && x.id ? x.id : newActionId(),
              action,
              status: status === "running" ? "pending" : status,
              proposedAt: typeof x.proposedAt === "string" ? x.proposedAt : new Date(0).toISOString(),
              href,
              operator: typeof x.operator === "object" && x.operator !== null ? x.operator as ChatAction["operator"] : undefined,
              ...(x.auto === true && { auto: true }),
            },
          ];
        })
      : undefined;
    const focusId = (r.focus as { conversationId?: unknown } | null | undefined)?.conversationId;
    out.push({
      id: r.id,
      role: r.role,
      content: connecting && r.content !== RECONNECT_HELP ? CONNECT_HELP : r.content,
      actions,
      error: r.error === true,
      ...(r.role === "user" && typeof focusId === "string" && focusId && { focus: { conversationId: focusId } }),
    });
  }
  return out;
}

/**
 * The answer of /api/aglabs/assistant. Streamed (application/x-ndjson):
 * reply text arrives in pieces through `onDelta`, then the checked answer.
 * Otherwise one JSON object, as for errors (409 and friends). Returns
 * null for a body that isn't JSON. Stopping rejects while reading.
 */
async function readAnswer(res: Response, onDelta: (piece: string) => void): Promise<Record<string, unknown> | null> {
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("application/x-ndjson") || !res.body) {
    const raw = await res.text();
    try {
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let done: Record<string, unknown> | null = null;
  const line = (text: string) => {
    if (!text.trim()) return;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return;
    }
    if (event.t === "d" && typeof event.v === "string") onDelta(event.v);
    else if (event.t === "error") throw new Error(typeof event.error === "string" ? event.error : "assistant_failed");
    else if (event.t === "done") {
      done = { ...event };
      delete done.t;
    }
  };
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    buffer += decoder.decode(value, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf("\n")) >= 0) {
      line(buffer.slice(0, cut));
      buffer = buffer.slice(cut + 1);
    }
  }
  line(buffer);
  if (!done) throw new Error("incomplete answer");
  return done;
}

class ApplyError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean
  ) {
    super(message);
  }
}

/** Creates the item of a card through the server, once per card id. */
async function applyAction(item: ChatAction, automatic = false): Promise<{ href?: string; undone?: boolean }> {
  if (item.action.kind === "open") return { href: item.action.href };
  if (item.action.kind === "message_draft") {
    // Never sent from here: the person reviews and sends it in Conversas.
    try {
      await navigator.clipboard.writeText(item.action.text);
    } catch {
      throw new ApplyError("Não consegui copiar o texto. Selecione e copie manualmente.", true);
    }
    return { href: `/inbox?c=${item.action.conversationId}` };
  }
  let res: Response;
  try {
    res = await fetch("/api/aglabs/assistant/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id, action: item.action, operator: item.operator, automatic }),
    });
  } catch {
    throw new ApplyError("Sem conexão. Tente de novo.", true);
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 409) throw new ApplyError("Ainda estou criando isso. Tente de novo em instantes.", true);
  if (!res.ok) throw new ApplyError(typeof data?.error === "string" ? data.error : "Falhou", true);
  // A repeat of a card that was undone in the meantime stays undone.
  return { href: typeof data?.href === "string" ? data.href : undefined, undone: data?.undone === true };
}

const DONE_TOAST: Record<AssistantAction["kind"], string | null> = {
  quick_reply: "Resposta rápida salva para a equipe.",
  template: null,
  automation: "Automação criada desligada. Revise e ative no editor.",
  open: null,
  message_draft: "Mensagem copiada. Cole na conversa, revise e envie.",
  note: "Nota salva na ficha do contato.",
  flow: "Fluxo salvo como rascunho. Revise e ative no editor.",
  stage: "Negócio movido no funil.",
  contact: "Contato salvo.",
  contact_edit: "Ficha atualizada.",
  deal: "Negócio aberto no funil.",
  tag: "Tag disponível para a equipe.",
  send: "Mensagem enviada.",
  deal_close: "Resultado atualizado.",
};

const CHANGED: Partial<Record<AssistantAction["kind"], string>> = {
  stage: "o negócio já mudou de etapa depois disso.",
  contact: "o contato já tem conversa, negócio ou foi editado.",
  contact_edit: "a ficha foi editada depois disso.",
  deal: "o negócio já foi mexido depois disso.",
  deal_close: "o negócio já foi mexido depois disso.",
};

/** Reverts an applied note or stage move through the server. */
async function undoAction(item: ChatAction): Promise<void> {
  let res: Response;
  try {
    res = await fetch("/api/aglabs/assistant/undo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id, kind: item.action.kind }),
    });
  } catch {
    throw new Error("Sem conexão. Tente de novo.");
  }
  if (res.status === 409) throw new Error(CHANGED[item.action.kind] ?? "isso já mudou depois.");
  if (!res.ok) throw new Error("não foi possível desfazer.");
}

export function AssistantChatProvider({ children }: { children: ReactNode }) {
  const { accountId, user, canEditSettings } = useAuth();
  const key = accountId && user?.id ? `aglabs-assistant-chat:${accountId}:${user.id}` : null;
  const [store, setStore] = useState<{ key: string | null; messages: ChatMessage[] }>({
    key: null,
    messages: [],
  });
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  // Load this person's conversation once the account is known.
  useEffect(() => {
    if (!key) return;
    let saved: ChatMessage[] = [];
    try {
      saved = restoreMessages(JSON.parse(localStorage.getItem(key) ?? "[]"), canEditSettings);
    } catch {
      saved = [];
    }
    setStore({ key, messages: saved });
  }, [key, canEditSettings]);

  const messages = useMemo(() => (store.key === key ? store.messages : []), [store, key]);
  const ready = key !== null && store.key === key;
  messagesRef.current = messages;
  const hasConnectHelp = ready && messages.some(isConnectHelp);

  const update = useCallback(
    (fn: (prev: ChatMessage[]) => ChatMessage[]) => {
      setStore((prev) => {
        const next = fn(prev.key === key ? prev.messages : []).slice(-MAX_STORED);
        if (key) {
          try {
            localStorage.setItem(key, JSON.stringify(next));
          } catch {
            // storage full or blocked: keep it in memory
          }
        }
        return { key, messages: next };
      });
    },
    [key]
  );

  // The "connect the AI" notices go away once the AI is connected: checked
  // when the conversation loads and right after connecting here.
  useEffect(() => {
    if (!hasConnectHelp) return;
    let live = true;
    const check = () => {
      loadAiConfigState()
        .then((config) => {
          if (live && isConnected(config)) update(dropConnectHelp);
        })
        .catch(() => {
          // still unknown: the notice stays until the next check
        });
    };
    check();
    window.addEventListener(AI_CONNECTED_EVENT, check);
    return () => {
      live = false;
      window.removeEventListener(AI_CONNECTED_EVENT, check);
    };
  }, [hasConnectHelp, update]);

  const send = useCallback(
    async (text: string, opts?: { focus?: { conversationId: string } }) => {
      const content = text.trim();
      if (!content || busy) return;
      const focus = opts?.focus?.conversationId ? { conversationId: opts.focus.conversationId } : undefined;
      const userMsg: ChatMessage = { id: newId(), role: "user", content, ...(focus && { focus }) };
      const history = [...messagesRef.current.filter((m) => !m.error), userMsg];
      update((prev) => [...prev, userMsg]);
      setBusy(true);
      const controller = new AbortController();
      abortRef.current = controller;
      // Streamed text, painted at most once per frame.
      let written = "";
      let frame = 0;
      const paint = () => {
        frame = 0;
        setDraft(written);
      };
      try {
        const turns: ChatTurn[] = history.slice(-TURNS_SENT).map((m) => ({ role: m.role, content: turnText(m) }));
        const res = await fetch("/api/aglabs/assistant", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: turns, focus, stream: true }),
          signal: controller.signal,
        });
        // Reading the body can still be stopped: an abort here rejects and
        // goes to the catch below as "Interrompido". A body that isn't JSON
        // is a failed answer, never an empty one.
        const data = await readAnswer(res, (piece) => {
          written += piece;
          if (!frame) frame = requestAnimationFrame(paint);
        });
        if (res.status === 409 && (data?.error === "ai_not_configured" || data?.error === "ai_key_unreadable")) {
          update((prev) => [
            ...prev,
            {
              id: newId(),
              role: "assistant",
              error: true,
              content: data.error === "ai_key_unreadable" ? RECONNECT_HELP : CONNECT_HELP,
              actions: canEditSettings ? newActions([TOM_CONNECT_ACTION]) : [],
            },
          ]);
          return;
        }
        if (!res.ok) throw new Error(typeof data?.error === "string" ? data.error : `HTTP ${res.status}`);
        if (!data || (typeof data.reply !== "string" && !Array.isArray(data.actions))) {
          throw new Error("invalid answer");
        }
        // With autonomy on, notes and stage moves apply right away (#47).
        const autonomous = data.autonomy === true;
        const actions = (Array.isArray(data.actions) ? newActions(data.actions as AssistantAction[]) : []).map(
          (a): ChatAction => {
            if (isOperatorAction(a.action)) {
              const operator = data.operator as ChatAction["operator"];
              if (!operator?.id) return a;
              return { ...a, id: operator.id, operator, ...(operator.auto && { status: "running", auto: true }) };
            }
            return autonomous && AUTONOMOUS_KINDS.has(a.action.kind) ? { ...a, status: "running", auto: true } : a;
          }
        );
        const messageId = newId();
        // The final text replaces the streamed one in the same render.
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        setDraft(null);
        update((prev) => [...prev, { id: messageId, role: "assistant", content: String(data.reply ?? ""), actions }]);
        const patch = (index: number, change: Partial<ChatAction>) =>
          update((prev) =>
            prev.map((m) =>
              m.id === messageId && m.actions
                ? { ...m, actions: m.actions.map((a, i) => (i === index ? { ...a, ...change } : a)) }
                : m
            )
          );
        for (const [index, item] of actions.entries()) {
          if (!item.auto) continue;
          try {
            const { href, undone } = await applyAction(item, true);
            patch(index, { status: undone ? "undone" : "done", href });
          } catch (err) {
            // Not applied: it becomes a normal card to confirm.
            patch(index, { status: "pending", auto: false });
            toast.error(`Não consegui aplicar sozinho: ${err instanceof Error ? err.message : "erro desconhecido"}`);
          }
        }
      } catch (err) {
        if (controller.signal.aborted) {
          // What was already written stays, marked as interrupted.
          const partial = written.trim();
          update((prev) => [
            ...prev,
            { id: newId(), role: "assistant", error: true, content: partial ? `${partial}\n\nInterrompido.` : "Interrompido." },
          ]);
          return;
        }
        console.error("[aglabs/assistant] request failed", err);
        update((prev) => [
          ...prev,
          {
            id: newId(),
            role: "assistant",
            error: true,
            content: "Não consegui responder agora. Tente de novo em instantes.",
          },
        ]);
      } finally {
        if (frame) cancelAnimationFrame(frame);
        setDraft(null);
        if (abortRef.current === controller) abortRef.current = null;
        setBusy(false);
      }
    },
    [busy, update, canEditSettings]
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const retry = useCallback(() => {
    const list = messagesRef.current;
    let i = list.length - 1;
    while (i >= 0 && list[i].role !== "user") i--;
    if (i < 0 || busy) return;
    const last = list[i];
    const kept = list.slice(0, i);
    messagesRef.current = kept;
    update(() => kept);
    void send(last.content, last.focus ? { focus: last.focus } : undefined);
  }, [busy, send, update]);

  const setActionStatus = useCallback(
    (messageId: string, index: number, patch: Partial<ChatAction>) =>
      update((prev) =>
        prev.map((m) =>
          m.id === messageId && m.actions
            ? { ...m, actions: m.actions.map((a, i) => (i === index ? { ...a, ...patch } : a)) }
            : m
        )
      ),
    [update]
  );

  const confirm = useCallback(
    async (messageId: string, index: number) => {
      const item = messagesRef.current.find((m) => m.id === messageId)?.actions?.[index];
      if (!item || item.status !== "pending") return false;
      setActionStatus(messageId, index, { status: "running" });
      try {
        const { href, undone } = await applyAction(item);
        setActionStatus(messageId, index, { status: undone ? "undone" : "done", href });
        const msg = undone ? null : DONE_TOAST[item.action.kind];
        if (msg) toast.success(msg);
        return true;
      } catch (err) {
        setActionStatus(messageId, index, { status: "pending" });
        toast.error(`Não deu certo: ${err instanceof Error ? err.message : "erro desconhecido"}`);
        return false;
      }
    },
    [setActionStatus]
  );

  const undo = useCallback(
    async (messageId: string, index: number) => {
      const item = messagesRef.current.find((m) => m.id === messageId)?.actions?.[index];
      if (!item || item.status !== "done" || !(AUTONOMOUS_KINDS.has(item.action.kind) || item.action.kind === "deal_close")) return;
      try {
        await undoAction(item);
        setActionStatus(messageId, index, { status: "undone" });
        toast.success("Desfeito.");
      } catch (err) {
        toast.error(`Não deu para desfazer: ${err instanceof Error ? err.message : "erro desconhecido"}`);
      }
    },
    [setActionStatus]
  );
  const dismiss = useCallback(
    (messageId: string, index: number) => setActionStatus(messageId, index, { status: "dismissed" }),
    [setActionStatus]
  );

  const reset = useCallback(() => update(() => []), [update]);

  const value = useMemo<ChatContextValue>(
    () => ({ messages, ready, busy, stop, retry, send, confirm, undo, dismiss, reset }),
    [messages, ready, busy, stop, retry, send, confirm, undo, dismiss, reset]
  );
  return (
    <ChatContext.Provider value={value}>
      <DraftContext.Provider value={draft}>{children}</DraftContext.Provider>
    </ChatContext.Provider>
  );
}

/** The reply Tom is writing right now, or null. */
export function useAssistantDraft(): string | null {
  return useContext(DraftContext);
}

export function useAssistantChat(): ChatContextValue {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error("useAssistantChat outside AssistantChatProvider");
  return ctx;
}
