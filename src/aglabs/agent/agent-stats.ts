"use client";

// AG LABS: what the customer-service agent did in the last days
// (migration 9018). Shown as one line on the Atendimento page.
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export const AGENT_STATS_DAYS = 7;

export interface AgentStats {
  conversations: number;
  withoutTeam: number;
  handedOff: number;
}

const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);

export function parseAgentStats(raw: unknown): AgentStats | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  return { conversations: count(r.conversations), withoutTeam: count(r.withoutTeam), handedOff: count(r.handedOff) };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "12 conversas · 9 sem a equipe · 3 passadas para a equipe"; null when there is nothing yet. */
export function agentStatsLine(s: AgentStats | null): string | null {
  if (!s || s.conversations === 0) return null;
  const parts = [plural(s.conversations, "conversa", "conversas"), `${s.withoutTeam} sem a equipe`];
  if (s.handedOff > 0) parts.push(`${s.handedOff} ${s.handedOff === 1 ? "passada" : "passadas"} para a equipe`);
  return parts.join(" · ");
}

export function useAgentStats(accountId: string | null | undefined): AgentStats | null {
  const [state, setState] = useState<{ accountId: string; stats: AgentStats | null } | null>(null);
  useEffect(() => {
    if (!accountId) return;
    let live = true;
    const since = new Date(Date.now() - AGENT_STATS_DAYS * 86_400_000).toISOString();
    createClient()
      .rpc("aglabs_agent_stats", { p_account_id: accountId, p_since: since })
      .then(({ data, error }) => {
        if (live) setState({ accountId, stats: error ? null : parseAgentStats(data) });
      });
    return () => {
      live = false;
    };
  }, [accountId]);
  return state && state.accountId === accountId ? state.stats : null;
}
