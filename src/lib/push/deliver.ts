import { sendNotification, WebPushError } from "web-push";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isSupportedPushEndpoint, webPushConfig } from "./subscription";

interface AccountPush {
  accountId: string;
  /** Omit to notify the subscribed team when an inbox message has no assignee. */
  userIds?: readonly string[];
  kind: "call" | "message" | "transfer";
  conversationId?: string;
  callId?: string;
}

export async function sendAccountPush({ accountId, userIds, kind, conversationId, callId }: AccountPush): Promise<void> {
  const vapidDetails = webPushConfig();
  if (!vapidDetails || userIds?.length === 0) return;
  try {
    const db = supabaseAdmin();
    const { data: subscriptions, error } = await db.rpc("web_push_recipients", {
      p_account_id: accountId, p_user_ids: userIds ?? null, p_kind: kind,
    });
    if (error) {
      console.warn("[push] Could not resolve recipients", error.code);
      return;
    }
    const payload = JSON.stringify({ kind, conversationId, callId });
    const rows = subscriptions as Array<{ endpoint: string; p256dh: string; auth: string }>;
    await Promise.all(rows.map(async ({ endpoint, p256dh, auth }) => {
      if (!isSupportedPushEndpoint(endpoint)) return;
      try {
        await sendNotification({ endpoint, keys: { p256dh, auth } }, payload, {
          vapidDetails,
          TTL: kind === "call" ? 45 : 3600,
          urgency: kind === "call" ? "high" : "normal",
          timeout: 4000,
        });
      } catch (error) {
        if (error instanceof WebPushError && (error.statusCode === 410 || error.statusCode === 404)) {
          await db.from("web_push_subscriptions").delete().eq("account_id", accountId).eq("endpoint", endpoint);
        } else {
          console.warn("[push] Delivery failed", error instanceof WebPushError ? error.statusCode : undefined);
        }
      }
    }));
  } catch {
    console.warn("[push] Delivery unavailable");
  }
}
