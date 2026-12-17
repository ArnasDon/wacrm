import { supabaseAdmin } from "@/lib/supabase/admin";

export interface FlowSweepResult {
  processed: number;
  failed: number;
  oldestPendingAt: string | null;
}

/**
 * Closes the flow runs whose customer stopped answering, each with the limit
 * of its own flow. A single statement: either all of them are closed and
 * noted, or it throws and none is.
 */
export async function sweepStaleFlowRuns(): Promise<FlowSweepResult> {
  const { data, error } = await supabaseAdmin().rpc("expire_flow_runs");
  if (error) throw error;
  return { processed: Number(data ?? 0), failed: 0, oldestPendingAt: null };
}
