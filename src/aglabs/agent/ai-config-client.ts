"use client";

// AG LABS: the account's AI setup as the browser sees it, over upstream's
// /api/ai/config (GET never returns the key). Shared by the AI connection
// (onboarding and the agent page) and the agent's behavior form.
import type { AiProvider } from "@/lib/ai/types";

export interface AiConfigState {
  configured: boolean;
  provider?: AiProvider;
  model?: string;
  base_url?: string | null;
  system_prompt?: string | null;
  is_active?: boolean;
  auto_reply_enabled?: boolean;
  auto_reply_max_per_conversation?: number;
  handoff_agent_id?: string | null;
  has_key?: boolean;
  key_unreadable?: boolean;
  has_embeddings_key?: boolean;
}

/** Fired on window after the AI is connected or its setup saved here. */
export const AI_CONNECTED_EVENT = "aglabs-ai-connected";

export function isConnected(config: AiConfigState | null): boolean {
  return !!config?.configured && !!config.has_key && !config.key_unreadable;
}

export async function loadAiConfigState(): Promise<AiConfigState> {
  const res = await fetch("/api/ai/config", { cache: "no-store" });
  const data = (await res.json().catch(() => null)) as (AiConfigState & { error?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.error || "Não consegui ler a configuração da IA.");
  return data;
}

export interface AiConfigPatch {
  provider?: AiProvider;
  model?: string;
  base_url?: string | null;
  api_key?: string;
  system_prompt?: string | null;
  is_active?: boolean;
  auto_reply_enabled?: boolean;
  auto_reply_max_per_conversation?: number;
  handoff_agent_id?: string | null;
}

/**
 * Saves a change over the current setup. Upstream's POST is a full upsert,
 * so every field goes along; the key goes only when it changes (otherwise
 * the stored one is reused) and the handoff target only when edited.
 */
export async function saveAiConfig(current: AiConfigState, patch: AiConfigPatch): Promise<void> {
  const provider = patch.provider ?? current.provider;
  const model = patch.model ?? current.model;
  if (!provider || !model) throw new Error("Conecte a IA primeiro.");
  const body: Record<string, unknown> = {
    provider,
    model,
    system_prompt: patch.system_prompt !== undefined ? patch.system_prompt : (current.system_prompt ?? null),
    is_active: patch.is_active ?? current.is_active ?? true,
    auto_reply_enabled: patch.auto_reply_enabled ?? current.auto_reply_enabled ?? false,
    auto_reply_max_per_conversation: patch.auto_reply_max_per_conversation ?? current.auto_reply_max_per_conversation ?? 3,
  };
  if (patch.api_key) body.api_key = patch.api_key;
  if (patch.base_url !== undefined) body.base_url = patch.base_url;
  if (patch.handoff_agent_id !== undefined) body.handoff_agent_id = patch.handoff_agent_id ?? "";
  const res = await fetch("/api/ai/config", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error || "Não consegui salvar. Tente de novo.");
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(AI_CONNECTED_EVENT));
}

export const PROVIDER_NAMES: Record<AiProvider, string> = {
  chatgpt: "ChatGPT (assinatura)",
  openai: "OpenAI",
  anthropic: "Anthropic",
  openai_compatible: "OpenRouter / compatível",
};
