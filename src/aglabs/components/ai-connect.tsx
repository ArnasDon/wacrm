"use client";

// AG LABS: connect the AI that answers customers and powers the assistant.
// Two ways, as in Rakazo's model setup: the ChatGPT Plus/Pro subscription
// (device-code sign-in, /api/aglabs/ai/chatgpt) or an API key (OpenAI,
// Anthropic, OpenRouter). Used by the onboarding and by the agent page.
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowUpRight, Check, CheckCircle2, Copy, Eye, EyeOff, KeyRound, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { invalidateAiAccountStatus } from "@/lib/ai/account-status-cache";
import { AI_CONNECTED_EVENT, isConnected, loadAiConfigState, PROVIDER_NAMES, saveAiConfig, type AiConfigState } from "@/aglabs/agent/ai-config-client";

type KeyProvider = "openai" | "anthropic" | "openrouter";
const KEY_PROVIDERS: Record<
  KeyProvider,
  { label: string; provider: "openai" | "anthropic" | "openai_compatible"; model: string; baseUrl?: string; keys: string; placeholder: string }
> = {
  openai: { label: "OpenAI", provider: "openai", model: "gpt-5.4-mini", keys: "https://platform.openai.com/api-keys", placeholder: "sk-..." },
  anthropic: {
    label: "Anthropic",
    provider: "anthropic",
    model: "claude-haiku-4-5-20251001",
    keys: "https://console.anthropic.com/settings/keys",
    placeholder: "sk-ant-...",
  },
  openrouter: {
    label: "OpenRouter",
    provider: "openai_compatible",
    model: "openai/gpt-5.4-mini",
    baseUrl: "https://openrouter.ai/api/v1",
    keys: "https://openrouter.ai/keys",
    placeholder: "sk-or-...",
  },
};

interface Device {
  ticket: string;
  userCode: string;
  verifyUrl: string;
  securityUrl: string;
  intervalMs: number;
  expiresAt: number;
}

interface ChatGptInfo {
  email: string | null;
  model: string;
  models: string[];
}

/** `about` (company: what it does) becomes the agent's context when the
 *  setup has none yet. `compact` stacks the choices for narrow panels. */
export function AiConnect({
  onConnected,
  about,
  compact = false,
  onDone,
}: {
  onConnected?: () => void;
  about?: string | null;
  compact?: boolean;
  /** Shows a compact OK once connected, to leave the screen. Gets the
   * configuration this component already reloaded after connecting. */
  onDone?: (config: AiConfigState) => void;
}) {
  const { accountId } = useAuth();
  const [loadFailed, setLoadFailed] = useState(false);
  const [config, setConfig] = useState<AiConfigState | null>(null);
  const [chat, setChat] = useState<ChatGptInfo | null>(null);
  const [editing, setEditing] = useState(false);
  const [way, setWay] = useState<"subscription" | "key">("subscription");
  const [device, setDevice] = useState<Device | null>(null);
  const [signin, setSignin] = useState<"idle" | "starting" | "waiting" | "expired">("idle");
  const [copied, setCopied] = useState(false);
  const [keyProvider, setKeyProvider] = useState<KeyProvider>("openai");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const next = await loadAiConfigState();
    setConfig(next);
    if (next.provider === "chatgpt") {
      const res = await fetch("/api/aglabs/ai/chatgpt", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      setChat(res.ok && data?.connected ? { email: data.email ?? null, model: data.model, models: data.models ?? [] } : null);
    } else {
      setChat(null);
    }
    return next;
  }, []);

  const loadOrShowError = useCallback(async () => {
    setLoadFailed(false);
    try {
      await load();
    } catch {
      setLoadFailed(true);
    }
  }, [load]);

  useEffect(() => {
    void loadOrShowError();
  }, [loadOrShowError]);

  // Kept in a ref so a parent that re-renders doesn't restart the polling.
  const onConnectedRef = useRef(onConnected);
  useEffect(() => {
    onConnectedRef.current = onConnected;
  }, [onConnected]);

  const connected = useCallback(async () => {
    if (accountId) invalidateAiAccountStatus(accountId);
    setDevice(null);
    setSignin("idle");
    setApiKey("");
    setEditing(false);
    await loadOrShowError();
    window.dispatchEvent(new Event(AI_CONNECTED_EVENT));
    toast.success("IA conectada");
    onConnectedRef.current?.();
  }, [accountId, loadOrShowError]);

  // The browser asks the server, which asks OpenAI once per call.
  useEffect(() => {
    if (signin !== "waiting" || !device) return;
    let stopped = false;
    let delay = device.intervalMs;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (stopped) return;
      if (Date.now() > device.expiresAt) return setSignin("expired");
      try {
        const res = await fetch("/api/aglabs/ai/chatgpt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "poll", ticket: device.ticket }),
        });
        const data = await res.json().catch(() => null);
        if (stopped) return;
        if (res.ok && data?.status === "connected") return void connected();
        if (data?.status === "expired") return setSignin("expired");
        if (!res.ok) {
          toast.error(data?.error || "O login no ChatGPT falhou. Gere outro código.");
          return setSignin("expired");
        }
        if (data?.slowDown) delay += 5000;
      } catch {
        // offline for a moment: keep waiting
      }
      if (!stopped) timer = setTimeout(tick, delay);
    };
    timer = setTimeout(tick, delay);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [signin, device, connected]);

  const start = async () => {
    setSignin("starting");
    setCopied(false);
    try {
      const res = await fetch("/api/aglabs/ai/chatgpt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start" }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.userCode) throw new Error(data?.error || "Não consegui gerar o código. Tente de novo.");
      setDevice(data as Device);
      setSignin("waiting");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não consegui gerar o código.");
      setSignin("idle");
    }
  };

  const copyAndOpen = (code: string) => {
    navigator.clipboard?.writeText(code).then(
      () => setCopied(true),
      () => undefined
    );
  };

  const saveKey = async () => {
    if (!config) return;
    const p = KEY_PROVIDERS[keyProvider];
    setSaving(true);
    try {
      await saveAiConfig(config, {
        provider: p.provider,
        model: p.model,
        api_key: apiKey.trim(),
        ...(p.baseUrl ? { base_url: p.baseUrl } : {}),
        system_prompt: config.system_prompt || about || null,
      });
      await connected();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "A chave não funcionou.");
    } finally {
      setSaving(false);
    }
  };

  const changeModel = async (model: string) => {
    if (!config || !chat || model === chat.model) return;
    setSaving(true);
    try {
      await saveAiConfig(config, { model });
      await load();
      toast.success("Modelo alterado");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não consegui trocar o modelo.");
    } finally {
      setSaving(false);
    }
  };

  if (loadFailed) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        Não consegui carregar a conexão da IA.
        <Button type="button" variant="outline" size="sm" onClick={loadOrShowError}>Tentar de novo</Button>
      </div>
    );
  }

  if (!config) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Carregando…
      </div>
    );
  }

  if (isConnected(config) && !editing) {
    const provider = config.provider ?? "openai";
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3">
        <CheckCircle2 className="size-5 shrink-0 text-emerald-600 dark:text-emerald-500" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground">
            {PROVIDER_NAMES[provider]}
            {chat?.email ? ` · ${chat.email}` : ""}
          </p>
          {provider !== "chatgpt" && <p className="text-xs text-muted-foreground">Modelo {config.model}</p>}
        </div>
        {provider === "chatgpt" && chat && chat.models.length > 0 && (
          <Select value={chat.model} onValueChange={(v) => v && changeModel(String(v))} disabled={saving}>
            <SelectTrigger size="sm" className="w-44" aria-label="Modelo">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(chat.models.includes(chat.model) ? chat.models : [chat.model, ...chat.models]).map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
          Trocar
        </Button>
        {onDone && (
          <Button size="sm" onClick={() => onDone(config)} disabled={saving}>
            OK
          </Button>
        )}
      </div>
    );
  }

  const p = KEY_PROVIDERS[keyProvider];
  return (
    <div className="flex flex-col gap-4 text-left">
      {config.key_unreadable && (
        <p role="alert" className="text-sm text-muted-foreground">Não consegui ler a credencial salva. Conecte a IA de novo.</p>
      )}
      <div role="radiogroup" aria-label="Como conectar" className={cn("grid gap-2", !compact && "sm:grid-cols-2")}>
        <Choice
          selected={way === "subscription"}
          onClick={() => setWay("subscription")}
          icon={<Sparkles className="size-4" />}
          title="Assinatura do ChatGPT"
          text="Plus ou Pro. Usa o limite da sua assinatura."
        />
        <Choice
          selected={way === "key"}
          onClick={() => setWay("key")}
          icon={<KeyRound className="size-4" />}
          title="Chave de API"
          text="OpenAI, Anthropic ou OpenRouter. Paga por uso."
        />
      </div>

      {way === "subscription" ? (
        <ol className="flex flex-col gap-3 rounded-xl border border-border p-4">
          <Step n={1} done={signin === "waiting"}>
            <p className="text-sm text-foreground">Ative o login por código no ChatGPT</p>
            <p className="text-xs text-muted-foreground">Configurações → Segurança. Em contas de empresa, quem administra precisa liberar.</p>
            <a
              href={device?.securityUrl ?? "https://chatgpt.com/#settings/Security"}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Abrir o ChatGPT <ArrowUpRight className="size-3" />
            </a>
          </Step>
          <Step n={2} done={false}>
            {signin === "waiting" && device ? (
              <>
                <p className="text-sm text-foreground">Digite este código na página da OpenAI</p>
                <p className="my-1 font-mono text-2xl font-semibold tracking-[0.18em] text-foreground">{device.userCode}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={device.verifyUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => copyAndOpen(device.userCode)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                    {copied ? "Copiado, abrir de novo" : "Copiar e abrir"}
                  </a>
                  <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" /> Aguardando você entrar…
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  O código vale 15 minutos.{" "}
                  <button type="button" onClick={start} className="font-medium text-primary hover:underline">
                    Gerar outro
                  </button>
                </p>
              </>
            ) : (
              <>
                <p className="text-sm text-foreground">Entre com a sua conta</p>
                {signin === "expired" && (
                  <p className="text-xs text-destructive">O código expirou ou foi recusado. Gere outro.</p>
                )}
                <Button size="sm" className="mt-1.5 w-fit" onClick={start} disabled={signin === "starting"}>
                  {signin === "starting" && <Loader2 className="size-3.5 animate-spin" />}
                  Entrar com ChatGPT
                </Button>
              </>
            )}
          </Step>
        </ol>
      ) : (
        <div className="flex flex-col gap-3 rounded-xl border border-border p-4">
          <div role="radiogroup" aria-label="Provedor" className="flex gap-1 rounded-lg bg-muted p-0.5">
            {(Object.keys(KEY_PROVIDERS) as KeyProvider[]).map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={keyProvider === id}
                onClick={() => setKeyProvider(id)}
                className={cn(
                  "flex-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition",
                  keyProvider === id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {KEY_PROVIDERS[id].label}
              </button>
            ))}
          </div>
          <div className="relative">
            <Input
              type={showKey ? "text" : "password"}
              aria-label="Chave de API"
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={p.placeholder}
              className="pr-10"
            />
            <button
              type="button"
              aria-label={showKey ? "Esconder chave" : "Mostrar chave"}
              onClick={() => setShowKey((v) => !v)}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
            >
              {showKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <a
              href={p.keys}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Onde consigo a chave? <ArrowUpRight className="size-3" />
            </a>
            <Button size="sm" onClick={saveKey} disabled={saving || apiKey.trim().length < 10}>
              {saving && <Loader2 className="size-3.5 animate-spin" />}
              {saving ? "Testando…" : "Salvar e testar"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Modelo {p.model}. A chave fica guardada com criptografia.</p>
        </div>
      )}

      {isConnected(config) && (
        <button
          type="button"
          onClick={() => {
            setEditing(false);
            setDevice(null);
            setSignin("idle");
          }}
          className="self-start text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          Manter a conexão atual
        </button>
      )}
    </div>
  );
}

function Choice({
  selected,
  onClick,
  icon,
  title,
  text,
}: {
  selected: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  text: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      className={cn(
        "flex flex-col gap-1 rounded-xl border p-3 text-left transition",
        selected ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"
      )}
    >
      <span className={cn("flex items-center gap-2 text-sm font-medium", selected ? "text-foreground" : "text-foreground/90")}>
        <span className={selected ? "text-primary" : "text-muted-foreground"}>{icon}</span>
        {title}
      </span>
      <span className="text-xs text-muted-foreground">{text}</span>
    </button>
  );
}

function Step({ n, done, children }: { n: number; done: boolean; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
          done ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
        )}
      >
        {done ? <Check className="size-3" /> : n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </li>
  );
}
