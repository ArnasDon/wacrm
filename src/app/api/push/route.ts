import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { isSupportedPushEndpoint, parsePushSubscription, webPushConfig } from "@/lib/push/subscription";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function GET() {
  try {
    await requireRole("viewer");
    return Response.json({ publicKey: webPushConfig()?.publicKey ?? null });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId, userId } = await requireRole("viewer");
    if (!webPushConfig()) return Response.json({ error: "Push is unavailable" }, { status: 503 });
    const subscription = parsePushSubscription(await request.json().catch(() => null));
    if (!subscription) return Response.json({ error: "Invalid push subscription" }, { status: 400 });
    const { endpoint, keys } = subscription;
    const { data, error } = await supabaseAdmin().rpc("register_web_push", {
      p_account_id: accountId, p_user_id: userId, p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth,
    });
    if (error) return Response.json({ error: "Could not save the subscription" }, { status: 500 });
    if (!data) return Response.json({ error: "The browser subscription belongs to another session" }, { status: 409 });
    return new Response(null, { status: 204 });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const { accountId, userId } = await requireRole("viewer");
    const body = await request.json().catch(() => null);
    if (body?.all === true) {
      const { error } = await supabaseAdmin().from("web_push_subscriptions").delete()
        .eq("account_id", accountId).eq("user_id", userId);
      if (error) return Response.json({ error: "Could not remove the subscriptions" }, { status: 500 });
      return new Response(null, { status: 204 });
    }
    const endpoint = body?.endpoint;
    if (typeof endpoint !== "string" || endpoint.length > 2048 || !isSupportedPushEndpoint(endpoint)) return Response.json({ error: "Invalid push subscription" }, { status: 400 });
    const { error } = await supabaseAdmin().from("web_push_subscriptions").delete()
      .eq("account_id", accountId).eq("user_id", userId).eq("endpoint", endpoint);
    if (error) return Response.json({ error: "Could not remove the subscription" }, { status: 500 });
    return new Response(null, { status: 204 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
