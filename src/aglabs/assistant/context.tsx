"use client";

// AG LABS: the account's assistant (look + onboarding answers), read once
// per session from aglabs_assistant (migration 9003). Every screen that
// shows the assistant reads it from here.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { DEFAULT_LOOK, normalizeLook, type AssistantLook } from "./look";

export interface AssistantProfile extends AssistantLook {
  businessSummary: string;
  goals: string[];
  onboardingCompletedAt: string | null;
}

interface AssistantContextValue {
  profile: AssistantProfile;
  /** False until the row was read (or found missing). */
  loaded: boolean;
  /** True when the row exists in the database. */
  exists: boolean;
  /** Saves part of the profile (admins and owners only). */
  save: (patch: Partial<AssistantProfile>) => Promise<void>;
}

const DEFAULT_PROFILE: AssistantProfile = {
  ...DEFAULT_LOOK,
  businessSummary: "",
  goals: [],
  onboardingCompletedAt: null,
};

const AssistantContext = createContext<AssistantContextValue>({
  profile: DEFAULT_PROFILE,
  loaded: false,
  exists: false,
  save: async () => {},
});

interface Row {
  name: string;
  shape: string;
  eyes: string;
  color: string;
  business_summary: string | null;
  goals: string[] | null;
  onboarding_completed_at: string | null;
}

function fromRow(row: Row): AssistantProfile {
  return {
    ...normalizeLook(row),
    businessSummary: row.business_summary ?? "",
    goals: row.goals ?? [],
    onboardingCompletedAt: row.onboarding_completed_at,
  };
}

function toRow(patch: Partial<AssistantProfile>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.shape !== undefined) row.shape = patch.shape;
  if (patch.eyes !== undefined) row.eyes = patch.eyes;
  if (patch.color !== undefined) row.color = patch.color;
  if (patch.businessSummary !== undefined) row.business_summary = patch.businessSummary || null;
  if (patch.goals !== undefined) row.goals = patch.goals;
  if (patch.onboardingCompletedAt !== undefined) row.onboarding_completed_at = patch.onboardingCompletedAt;
  return row;
}

export function AssistantProvider({ children }: { children: ReactNode }) {
  const { accountId } = useAuth();
  const [state, setState] = useState<{
    accountId: string | null;
    profile: AssistantProfile;
    exists: boolean;
  } | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    void (async () => {
      const { data, error } = await createClient()
        .from("aglabs_assistant")
        .select("name, shape, eyes, color, business_summary, goals, onboarding_completed_at")
        .eq("account_id", accountId)
        .maybeSingle();
      if (cancelled) return;
      if (error) {
        // Without the row the app still works with the default look; the
        // onboarding stays hidden so a read error never blocks anyone.
        console.error("[aglabs/assistant] Could not load the assistant", error);
        setState({
          accountId,
          profile: { ...DEFAULT_PROFILE, onboardingCompletedAt: "unknown" },
          exists: false,
        });
        return;
      }
      setState({
        accountId,
        profile: data ? fromRow(data as Row) : DEFAULT_PROFILE,
        exists: Boolean(data),
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const save = useCallback(
    async (patch: Partial<AssistantProfile>) => {
      if (!accountId) throw new Error("No account");
      const { data, error } = await createClient()
        .from("aglabs_assistant")
        .upsert({ account_id: accountId, ...toRow(patch) }, { onConflict: "account_id" })
        .select("name, shape, eyes, color, business_summary, goals, onboarding_completed_at")
        .single();
      if (error) throw error;
      setState({ accountId, profile: fromRow(data as Row), exists: true });
    },
    [accountId]
  );

  const value = useMemo<AssistantContextValue>(() => {
    const current = state && state.accountId === accountId ? state : null;
    return {
      profile: current?.profile ?? DEFAULT_PROFILE,
      loaded: Boolean(current),
      exists: current?.exists ?? false,
      save,
    };
  }, [state, accountId, save]);

  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}

export function useAssistant(): AssistantContextValue {
  return useContext(AssistantContext);
}
