import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Delete what earlier calls with this contact left transcribed, one by one
 * through the endpoint that each call's own "delete" uses: the server decides
 * which ones this person may delete. Returns how many were deleted.
 */
export async function deleteRetainedTranscripts(db: SupabaseClient, contactId: string): Promise<number> {
  const { data: conversations, error } = await db.from("conversations").select("id").eq("contact_id", contactId);
  if (error) throw error;
  if (!conversations.length) return 0;
  const { data: calls, error: callsError } = await db.from("messages")
    .select("message_id, conversation_id").eq("content_type", "call").eq("call_outcome", "accepted")
    .in("conversation_id", conversations.map(({ id }) => id));
  if (callsError) throw callsError;
  let deleted = 0;
  for (const { message_id: call, conversation_id: conversation } of calls) {
    if (!call) continue;
    const found = await fetch(`/api/calls/transcript?${new URLSearchParams({ call, conversation })}`, { cache: "no-store" });
    const details = found.ok ? await found.json() : null;
    if (!details?.canDelete || !details.transcript?.transcript_text) continue;
    const response = await fetch(`/api/calls/transcript?id=${encodeURIComponent(details.id)}`, { method: "DELETE" });
    if (response.ok) deleted += 1;
  }
  return deleted;
}
