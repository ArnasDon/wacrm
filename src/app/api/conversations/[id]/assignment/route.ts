import { after } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { requirePermission } from "@/lib/auth/permissions-server";
import { canReply } from "@/lib/automations/can-reply";
import { sendAccountPush } from "@/lib/push/deliver";
import { supabaseAdmin } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId, supabase } = await requirePermission("conversations.write");
    const { id } = await params;
    const { assignedAgentId } = (await request.json().catch(() => null) ?? {}) as { assignedAgentId?: unknown };
    if (!UUID.test(id) || (assignedAgentId !== null && (typeof assignedAgentId !== "string" || !UUID.test(assignedAgentId)))) {
      return Response.json({ error: "Invalid assignment" }, { status: 400 });
    }

    if (assignedAgentId) {
      const { data, error } = await supabase.from("profiles").select("user_id")
        .eq("account_id", accountId).eq("user_id", assignedAgentId).maybeSingle();
      if (error || !data) return Response.json({ error: "Assignee not found" }, { status: 404 });
      if (!(await canReply(supabaseAdmin(), accountId, assignedAgentId))) {
        return Response.json({ error: "Assignee cannot reply to conversations" }, { status: 422 });
      }
    }

    const update = supabase.from("conversations").update({ assigned_agent_id: assignedAgentId })
      .eq("account_id", accountId).eq("id", id);
    const { data, error } = await (assignedAgentId
      ? update.or(`assigned_agent_id.is.null,assigned_agent_id.neq.${assignedAgentId}`)
      : update.not("assigned_agent_id", "is", null)).select("id").maybeSingle();

    if (error) return Response.json({ error: "Could not update the assignment" }, { status: 500 });
    if (!data) {
      const { data: existing } = await supabase.from("conversations").select("assigned_agent_id")
        .eq("account_id", accountId).eq("id", id).maybeSingle();
      if (!existing) return Response.json({ error: "Conversation not found" }, { status: 404 });
      if (existing.assigned_agent_id !== assignedAgentId) return Response.json({ error: "Assignment changed" }, { status: 409 });
    } else if (assignedAgentId && assignedAgentId !== userId) {
      after(() => sendAccountPush({ accountId, userIds: [assignedAgentId], kind: "transfer", conversationId: id }));
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
