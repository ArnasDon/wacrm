"use client";

// AG LABS: Briefing do dia (#47). What deserves attention in sales today,
// computed by the CRM (no AI, instant). Início only gets one line from the
// assistant (TomSpeech); the list lives on the assistant's screen, short
// and compact. Each item can go to the assistant, which reads the
// conversation and prepares a follow-up to review.
import { Fragment, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, RefreshCw, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useAssistant } from "@/aglabs/assistant/context";
import { useAssistantChat } from "@/aglabs/assistant/chat";
import { money, STALLED_DAYS, type Insights } from "@/aglabs/sales/insights";
import { briefingItems, plural, speechParts, type BriefingItem, type SpeechPart } from "@/aglabs/sales/briefing";

// One read serves Início and the assistant's screen; the API caches 60 s too.
const TTL_MS = 60_000;
let cache: { accountId: string; at: number; data: Insights } | null = null;

/** The day's sales insights, or null while loading; `failed` after an error. */
export function useSalesInsights() {
  const { accountId } = useAuth();
  const [state, setState] = useState<{ accountId: string; data: Insights | null; failed: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!accountId) return;
    if (attempt === 0 && cache?.accountId === accountId && Date.now() - cache.at < TTL_MS) return;
    let live = true;
    fetch("/api/aglabs/sales", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data: Insights) => {
        cache = { accountId, at: Date.now(), data };
        if (live) setState({ accountId, data, failed: false });
      })
      .catch((err) => {
        console.error("[aglabs/sales] insights failed", err);
        if (live) setState({ accountId, data: null, failed: true });
      });
    return () => {
      live = false;
    };
  }, [accountId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // A recent read shows at once, while a stale one refreshes behind it.
  const mine = state?.accountId === accountId ? state : null;
  const cached = cache?.accountId === accountId ? cache.data : null;
  return { data: mine?.data ?? (mine?.failed ? null : cached), failed: mine?.failed ?? false, retry };
}

const DISMISS_EVENT = "aglabs-speech-dismissed";
const today = () => new Date().toLocaleDateString("en-CA");
const dismissPrefix = (accountId: string, setup: boolean) =>
  `${setup ? "aglabs-setup-speech" : "aglabs-speech"}:${accountId}:`;
function subscribeDismiss(cb: () => void) {
  window.addEventListener(DISMISS_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(DISMISS_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

/** Início: what the assistant would tell you today, in one line, in a
 *  speech bubble above it. A pending setup comes first. Each part links to
 *  the screen that acts on it (waiting chats → Conversas, stalled deals →
 *  Funil, the rest → the day's list); "Ver" opens the first. It floats
 *  (absolute, placed by the caller), so showing or closing it never moves
 *  the page. Closed until tomorrow with ×. */
export function TomSpeech({ className, setup }: { className?: string; setup?: { text: string; href: string } | null }) {
  const { accountId } = useAuth();
  const { data } = useSalesInsights();
  const prefix = accountId ? dismissPrefix(accountId, !!setup) : null;
  const dismissed = useSyncExternalStore(
    subscribeDismiss,
    () => {
      if (!prefix) return true;
      try {
        return localStorage.getItem(`${prefix}${today()}`) === "1";
      } catch {
        return false;
      }
    },
    () => true
  );
  const parts: SpeechPart[] = setup?.text ? [] : data ? speechParts(data) : [];
  const href = setup?.text ? setup.href : parts[0]?.href;
  if ((!setup?.text && parts.length === 0) || !href || dismissed || !prefix) return null;

  const close = () => {
    try {
      const key = `${prefix}${today()}`;
      // A dismissed sales briefing must not hide a pending setup.
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k?.startsWith(prefix) && k !== key) localStorage.removeItem(k);
      }
      localStorage.setItem(key, "1");
    } catch {
      // private browsing: it comes back on the next visit
    }
    window.dispatchEvent(new Event(DISMISS_EVENT));
  };

  return (
    <div
      role="status"
      className={cn(
        // the tail points down at the avatar below its left edge (44 px wide)
        "relative flex w-max max-w-[min(28rem,calc(100vw-3rem))] items-center gap-2 rounded-2xl border border-border bg-card py-1.5 pr-1.5 pl-3.5 text-sm text-foreground shadow-sm",
        "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-300",
        "before:absolute before:-bottom-[7px] before:left-4 before:size-3 before:rotate-45 before:border-r before:border-b before:border-border before:bg-card",
        className
      )}
    >
      <span>
        {setup?.text ?? (
          <>
            Hoje tem{" "}
            {parts.map((part, i) => (
              <Fragment key={part.text}>
                {i > 0 && (i === parts.length - 1 ? " e " : ", ")}
                <Link
                  href={part.href}
                  prefetch={false}
                  className="underline decoration-border underline-offset-2 hover:decoration-foreground"
                >
                  {part.text}
                </Link>
              </Fragment>
            ))}
            .
          </>
        )}
      </span>
      <Link
        href={href}
        className="shrink-0 rounded-lg px-2 py-1 font-medium text-primary hover:bg-primary/10"
      >
        {setup ? "Continuar" : "Ver"}
      </Link>
      <button
        type="button"
        aria-label="Fechar até amanhã"
        onClick={close}
        className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

const SHOWN = 3;

/** The assistant's screen: the day's list, a few lines, more on demand. */
export function SalesBriefing({ className, onClose }: { className?: string; onClose?: () => void }) {
  const { isViewer } = useAuth();
  const { profile } = useAssistant();
  const { send, busy } = useAssistantChat();
  const router = useRouter();
  const { data, failed, retry } = useSalesInsights();
  const [all, setAll] = useState(false);

  if (failed) {
    return (
      <p className={cn("text-xs text-muted-foreground", className)}>
        Não consegui montar o briefing agora.{" "}
        <button type="button" onClick={retry} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
          <RefreshCw className="size-3" /> Tentar de novo
        </button>
      </p>
    );
  }
  if (!data) return null;
  const items = briefingItems(data);
  if (items.length === 0 && data.stats.openDeals === 0) return null;

  const { stats } = data;
  const canAsk = !isViewer;
  const ask = (item: BriefingItem) => {
    if (busy) return;
    void send(item.ask, item.conversationId ? { focus: { conversationId: item.conversationId } } : undefined);
    router.push("/assistente");
  };
  const shown = all ? items : items.slice(0, SHOWN);

  return (
    <section aria-label="Briefing do dia" className={cn("rounded-xl border border-border text-left", className)}>
      <header className="flex items-center justify-between gap-2 px-3 py-2">
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">Hoje</span> ·{" "}
          {plural(stats.openDeals, "negócio aberto", "negócios abertos")} · {money(stats.openValue, stats.currency)}
          {stats.winRate !== null && ` · conversão ${stats.winRate}%`}
          {stats.bottleneck && ` · gargalo em ${stats.bottleneck.stage}`}
        </p>
        {canAsk && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void send("Faça meu briefing comercial de hoje: prioridades, riscos e o próximo passo de cada negócio.")}
            className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
          >
            Analisar com {profile.name}
          </button>
        )}
        {onClose && (
          <button
            type="button"
            aria-label="Fechar"
            onClick={onClose}
            className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        )}
      </header>
      {data.stalledCount > 0 && (
        <p className="px-3 pb-2 text-xs text-muted-foreground">
          {plural(data.stalledCount, "negócio", "negócios")} há {STALLED_DAYS} dias ou mais sem atualização
        </p>
      )}
      {items.length > 0 && (
        <ul className="border-t border-border py-1">
          {shown.map((item) => (
            <li key={item.key} className="group flex items-center gap-2 px-3 py-1 hover:bg-muted/50">
              <span className="w-[5.5rem] shrink-0 text-[11px] font-medium text-muted-foreground">{item.kind}</span>
              <p className="min-w-0 flex-1 truncate text-sm">
                <span className="font-medium text-foreground">{item.who}</span>
                {item.what && <span className="text-muted-foreground"> · {item.what}</span>}
              </p>
              {canAsk && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => ask(item)}
                  className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium text-primary opacity-70 group-hover:opacity-100 hover:bg-primary/10 disabled:opacity-40"
                >
                  Preparar
                </button>
              )}
              {item.conversationId && (
                <Link
                  href={`/inbox?c=${item.conversationId}`}
                  aria-label={`Abrir conversa com ${item.who}`}
                  className="shrink-0 rounded-md p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <ChevronRight className="size-4" />
                </Link>
              )}
            </li>
          ))}
          {items.length > SHOWN && (
            <li className="px-3 py-1">
              <button type="button" onClick={() => setAll((v) => !v)} className="text-xs font-medium text-primary hover:underline">
                {all ? "Mostrar menos" : `Ver mais ${items.length - SHOWN}`}
              </button>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
