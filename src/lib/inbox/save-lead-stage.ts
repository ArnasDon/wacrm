import type { ConversationLeadStage } from "@/types";
import { isConversationLeadStage } from "./conversation-statuses";

export class LeadStageSaveError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "LeadStageSaveError";
  }
}

export async function saveConversationLeadStage(
  conversationId: string,
  stage: ConversationLeadStage,
  fetcher: typeof fetch = fetch,
): Promise<ConversationLeadStage> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetcher(
      "/api/conversations/" + encodeURIComponent(conversationId) + "/lead-stage",
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ lead_stage: stage }),
        signal: controller.signal,
      },
    );
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const code = response.status === 401 ? "unauthorized"
        : response.status === 429 ? "rate_limited"
        : typeof payload?.code === "string" ? payload.code
        : response.status === 403 ? "access_denied" : "lead_stage_save_failed";
      throw new LeadStageSaveError(code);
    }
    if (payload?.conversation?.id !== conversationId
      || payload.conversation.lead_stage !== stage
      || !isConversationLeadStage(payload.conversation.lead_stage)) {
      throw new LeadStageSaveError("lead_stage_save_failed");
    }
    return payload.conversation.lead_stage;
  } catch (error) {
    if (error instanceof LeadStageSaveError) throw error;
    throw new LeadStageSaveError("lead_stage_save_failed");
  } finally {
    clearTimeout(timeout);
  }
}
