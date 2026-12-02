"use client";

// AG LABS: what the customer-service agent's page needs, read once: the AI
// setup (upstream ai_configs over /api/ai/config), the team for the handoff
// and the automations that make the agent stand down. `save` writes over
// the current setup and reloads it.
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { invalidateAiAccountStatus } from "@/lib/ai/account-status-cache";
import { fetchAccountMembers } from "@/lib/account/members";
import { isConnected, loadAiConfigState, saveAiConfig, type AiConfigPatch, type AiConfigState } from "./ai-config-client";

export type AccountMember = Awaited<ReturnType<typeof fetchAccountMembers>>[number];

/** The steps of the agent's setup, in order. */
export const AGENT_STEPS = ["ia", "comportamento", "conhecimento"] as const;
export type AgentStep = (typeof AGENT_STEPS)[number];

export { isConnected };
export const hasInstructions = (c: AiConfigState | null) => !!c?.system_prompt?.trim();

/** The first step still missing, or null once the agent can answer (the
 *  knowledge base is optional). */
export function firstMissing(c: AiConfigState | null): AgentStep | null {
  if (!isConnected(c)) return "ia";
  if (!hasInstructions(c)) return "comportamento";
  return null;
}

export function useAgent(accountId: string | null) {
  const [config, setConfig] = useState<AiConfigState | null>(null);
  const [members, setMembers] = useState<AccountMember[]>([]);
  const [responders, setResponders] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const reload = useCallback(async () => {
    try {
      setConfig(await loadAiConfigState());
    } catch {
      setConfig({ configured: false });
    }
  }, []);

  useEffect(() => {
    void reload();
    void fetchAccountMembers().then(setMembers);
  }, [reload]);

  // Message-level automations make the agent stand down (upstream rule:
  // the customer never gets two answers), so the page names them.
  useEffect(() => {
    if (!accountId) return;
    createClient()
      .from("automations")
      .select("name")
      .eq("account_id", accountId)
      .eq("is_active", true)
      .in("trigger_type", ["new_message_received", "keyword_match"])
      .then(({ data }) => setResponders((data ?? []).map((r) => r.name as string)));
  }, [accountId]);

  /** Saves over the current setup; false (with a toast) when it fails. */
  const save = useCallback(
    async (patch: AiConfigPatch, done?: string): Promise<boolean> => {
      if (!config) return false;
      setSaving(true);
      try {
        await saveAiConfig(config, patch);
        if (accountId) invalidateAiAccountStatus(accountId);
        await reload();
        if (done) toast.success(done);
        return true;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Não consegui salvar.");
        return false;
      } finally {
        setSaving(false);
      }
    },
    [config, accountId, reload]
  );

  // A configuration another component already loaded (AiConnect after
  // connecting), so the page doesn't wait on its own reload.
  const adopt = useCallback((next: AiConfigState) => setConfig(next), []);

  return { config, members, responders, saving, reload, adopt, save };
}

export type AgentState = ReturnType<typeof useAgent>;
