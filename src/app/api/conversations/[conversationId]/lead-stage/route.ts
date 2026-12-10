import { NextResponse } from "next/server";
import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import { isUuid } from "@/lib/api/v1/pagination";
import { isConversationLeadStage } from "@/lib/inbox/conversation-statuses";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";

type Params = { params: Promise<{ conversationId: string }> };

function failure(code: string, status: number) {
  return NextResponse.json({ code }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId, role } = await getCurrentAccount();
    if (!hasMinRole(role, "agent")) return failure("insufficient_role", 403);
    const origin = request.headers.get("origin");
    if (request.headers.get("sec-fetch-site") === "cross-site") {
      return failure("origin_not_allowed", 403);
    }
    if (origin) {
      const requestUrl = new URL(request.url);
      const allowedOrigins = new Set([requestUrl.origin]);
      const host = request.headers.get("host");
      if (host) {
        try {
          const hostUrl = new URL(requestUrl.protocol + "//" + host);
          if (hostUrl.host === host && !hostUrl.username && !hostUrl.password) {
            allowedOrigins.add(hostUrl.origin);
          }
        } catch {}
      }
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
      if (siteUrl) {
        try { allowedOrigins.add(new URL(siteUrl).origin); } catch {}
      }
      if (!allowedOrigins.has(origin)) return failure("origin_not_allowed", 403);
    }
    const limit = checkRateLimit(
      "conversation-lead-stage:" + userId,
      RATE_LIMITS.send,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { conversationId } = await params;
    if (!isUuid(conversationId)) return failure("invalid_conversation_id", 400);
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return failure("invalid_content_type", 415);
    }
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)
      || Object.keys(body).length !== 1 || !("lead_stage" in body)
      || !isConversationLeadStage(body.lead_stage)) {
      return failure("invalid_lead_stage", 400);
    }

    const { data: existing, error: lookupError } = await supabase
      .from("conversations")
      .select("id")
      .eq("id", conversationId)
      .eq("account_id", accountId)
      .maybeSingle();
    if (lookupError) {
      console.error("[conversation-lead-stage] lookup failed", { code: lookupError.code });
      return failure("lead_stage_save_failed", 500);
    }
    if (!existing) return failure("conversation_not_found", 404);

    const { data, error } = await supabase
      .from("conversations")
      .update({ lead_stage: body.lead_stage })
      .eq("id", conversationId)
      .eq("account_id", accountId)
      .select("id, lead_stage")
      .maybeSingle();
    if (error) {
      console.error("[conversation-lead-stage] save failed", { code: error.code });
      if (["42703", "PGRST204"].includes(error.code) && /lead_stage/i.test(error.message)) {
        return failure("lead_stage_schema_missing", 503);
      }
      if (error.code === "42501") return failure("lead_stage_write_denied", 403);
      if (error.code === "23514") return failure("lead_stage_schema_mismatch", 409);
      return failure("lead_stage_save_failed", 500);
    }
    if (!data) return failure("conversation_not_found", 404);
    return NextResponse.json({ conversation: data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return toErrorResponse(error);
  }
}
