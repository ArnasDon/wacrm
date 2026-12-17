import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { admin, createChat, createCompany, dropCompany, must, provider, type Company } from "@/test/db/harness";

import { POST } from "./route";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

let company: Company;
beforeAll(async () => {
  company = await createCompany("outbound");
  await must(
    admin.from("call_workspace_settings").insert({
      account_id: company.accountId, phone_number_id: company.line, outbound_enabled: true,
    }).select(),
  );
  session.client = company.members.owner.client;
});
afterAll(() => dropCompany(company));
beforeEach(() => provider.reset());

test("pide permiso y llama a quien oculta su número (UPS-006)", async () => {
  const chat = await createChat(company);
  await admin.from("contacts").update({ phone: "", wa_user_id: "PE.1349" }).eq("id", chat.contactId);
  await must(admin.from("messages").insert({ conversation_id: chat.conversationId, sender_type: "customer", content_text: "hola" }).select());
  const post = (body: object) =>
    POST(new Request("http://localhost/api/calls/outbound", {
      method: "POST", body: JSON.stringify({ conversationId: chat.conversationId, ...body }),
    }));

  expect((await post({ action: "request_permission" })).status).toBe(200);
  expect(provider.calls.at(-1)!.body).toMatchObject({ recipient: "PE.1349", interactive: { type: "call_permission_request" } });

  provider.meta = ({ url }) =>
    url.includes("/call_permissions")
      ? Response.json({
          permission: { status: "temporary", expiration_time: Math.floor(Date.now() / 1000) + 3600 },
          actions: [{ action_name: "start_call", can_perform_action: true }],
        })
      : url.endsWith("/calls")
        ? Response.json({ calls: [{ id: `wacid.${chat.conversationId}` }] })
        : Response.json({ display_phone_number: "+51 900 000 000" });
  expect((await post({ id: crypto.randomUUID(), sdp: "v=0\r\n" })).status).toBe(202);
  const call = provider.calls.find(({ url }) => url.endsWith("/calls"))!;
  expect(call.body).toMatchObject({ action: "connect", recipient: "PE.1349" });
  expect(call.body).not.toHaveProperty("to");

  await admin.from("contacts").update({ wa_user_id: null }).eq("id", chat.contactId);
  expect((await post({ action: "request_permission" })).status).toBe(409);
});
