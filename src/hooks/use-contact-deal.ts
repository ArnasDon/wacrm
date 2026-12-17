"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Deal, PipelineStage } from "@/types";

interface ContactDeal {
  contactId: string;
  /** Latest open deal; null when the contact has none. */
  deal: Deal | null;
  stages: PipelineStage[];
}

/** The open deal whose stage a seller can read and move by hand from the chat. */
export function useContactDeal(contactId: string | undefined, enabled: boolean) {
  const [state, setState] = useState<ContactDeal | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!contactId || !enabled) return;
    let cancelled = false;
    void (async () => {
      const db = createClient();
      const { data: deal, error } = await db.from("deals").select("*, stage:pipeline_stages(*)")
        .eq("contact_id", contactId).eq("status", "open").order("updated_at", { ascending: false }).limit(1).maybeSingle();
      if (cancelled) return;
      if (error) {
        console.error("Failed to load the contact's deal:", error.message);
        return;
      }
      const { data: stages } = deal
        ? await db.from("pipeline_stages").select("*").eq("pipeline_id", deal.pipeline_id).order("position")
        : { data: [] };
      if (!cancelled) setState({ contactId, deal: deal as Deal | null, stages: (stages ?? []) as PipelineStage[] });
    })();
    return () => { cancelled = true; };
  }, [contactId, enabled, version]);

  const current = state && state.contactId === contactId ? state : null;
  const moveTo = useCallback(async (stageId: string): Promise<boolean> => {
    if (!current?.deal) return false;
    const { data, error } = await createClient().from("deals").update({ stage_id: stageId })
      .eq("id", current.deal.id).select("id").maybeSingle();
    if (error || !data) return false;
    const stage = current.stages.find((item) => item.id === stageId);
    setState({ ...current, deal: { ...current.deal, stage_id: stageId, stage } });
    return true;
  }, [current]);

  /** Read it again: it was created, edited or closed somewhere else. */
  const reload = useCallback(() => setVersion((n) => n + 1), []);

  return { loaded: current !== null, deal: current?.deal ?? null, stages: current?.stages ?? [], moveTo, reload };
}
