// What every call test needs: a line that rings, the signed webhooks of Meta
// and the buttons an agent sees.
import { createHmac } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { userByKey } from "./fixtures";
import { inboxFixture, providerFixture } from "./inbox";

const LINE = "e2e-phone-number";

export const answerButton = (page: Page) => page.getByRole("button", { name: /^(Answer|Contestar)$/ });
export const activeBar = (page: Page) => page.getByRole("button", { name: /^(Hang up|Hangup|Colgar|End)/i });
export const declineButton = (page: Page) => page.getByRole("button", { name: /^(Decline|Rechazar)$/ });
export const unix = () => String(Math.floor(Date.now() / 1000));

export async function setup(options: { assigned?: string; prioritySeconds?: number; outbound?: boolean; phoneEnding?: string } = {}) {
  const fixture = await inboxFixture();
  const provider = await providerFixture(fixture);
  const { admin, accountId } = fixture;
  const phone = `569${String(Date.now()).slice(-6)}${options.phoneEnding ?? "11"}`;
  const user = async (key: string) => {
    const { data, error } = await admin.from("profiles").select("user_id").eq("email", userByKey(key).email).single();
    if (error) throw error;
    return data.user_id as string;
  };
  for (const operation of [
    admin.from("contacts").update({ phone: `+${phone}` }).eq("id", fixture.contactId),
    admin.from("conversations").update({ assigned_agent_id: options.assigned ? await user(options.assigned) : null }).eq("id", fixture.id),
    admin.from("ai_configs").update({ auto_reply_enabled: true }).eq("account_id", accountId),
    admin.from("call_workspace_settings").upsert({
      account_id: accountId, phone_number_id: LINE, distribution_enabled: true, outbound_enabled: options.outbound ?? false,
      priority_seconds: options.prioritySeconds ?? 15, timezone: "UTC", weekdays: [1, 2, 3, 4, 5, 6, 7], work_start: "00:00", work_end: "24:00",
    }),
  ]) {
    const { error } = await operation;
    if (error) throw error;
  }
  return {
    ...fixture, phone,
    async session(callId: string) {
      const { data, error } = await admin.from("call_sessions").select("*").eq("wa_call_id", callId).maybeSingle();
      if (error) throw error;
      return data;
    },
    async cleanup() {
      await admin.from("call_sessions").delete().eq("account_id", accountId);
      await admin.from("call_workspace_settings").delete().eq("account_id", accountId);
      await provider.cleanup();
      await fixture.cleanup();
    },
  };
}

export async function webhook(page: Page, value: object) {
  const body = JSON.stringify({ entry: [{ id: "waba", changes: [{ field: "calls", value: {
    messaging_product: "whatsapp", metadata: { phone_number_id: LINE, display_phone_number: "15550000000" }, ...value,
  } }] }] });
  const signature = createHmac("sha256", process.env.META_APP_SECRET!).update(body).digest("hex");
  const response = await page.request.post("/api/whatsapp/webhook", {
    data: body, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${signature}` },
  });
  expect(response.status()).toBe(200);
}
