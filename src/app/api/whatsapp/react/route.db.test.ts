import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { anonClient, admin, createChat, createCompany, dropCompany, must, provider, type Company } from "@/test/db/harness";

import { POST } from "./route";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

let a: Company;
let b: Company;
let messageId: string;
beforeAll(async () => {
  a = await createCompany("react-a");
  b = await createCompany("react-b");
  const { conversationId } = await createChat(a);
  messageId = (await must(
    admin.from("messages").insert({
      conversation_id: conversationId, sender_type: "customer", content_text: "hola", message_id: `wamid.${conversationId}`,
    }).select("id").single(),
  )).id;
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(() => provider.reset());

const react = async (client: unknown, emoji: string) => {
  session.client = client;
  return (await POST(
    new Request("http://localhost/api/whatsapp/react", { method: "POST", body: JSON.stringify({ message_id: messageId, emoji }) }),
  )).status;
};
const reactions = () =>
  must(admin.from("message_reactions").select("actor_type, actor_id, emoji").eq("message_id", messageId));

test("un agente reacciona, cambia y quita su reacción", async () => {
  const { client, userId } = a.members.agent;
  expect(await react(client, "👍")).toBe(200);
  expect(await react(client, "🎉")).toBe(200);
  expect(await reactions()).toEqual([{ actor_type: "agent", actor_id: userId, emoji: "🎉" }]);
  expect(await react(client, "")).toBe(200);
  expect(await reactions()).toEqual([]);
});

test("ni un visor, ni otra empresa, ni sin sesión (TEST-003)", async () => {
  expect([
    await react(a.members.viewer.client, "👍"),
    await react(b.members.owner.client, "👍"),
    await react(anonClient(), "👍"),
  ]).toEqual([403, 404, 401]);
  expect(provider.calls).toEqual([]);
  expect(await reactions()).toEqual([]);
});

test("también a quien escribe sin mostrar su número (UPS-006)", async () => {
  const { contact_id } = await must(
    admin.from("messages").select("...conversations(contact_id)").eq("id", messageId).single(),
  ) as unknown as { contact_id: string };
  await admin.from("contacts").update({ phone: "", wa_user_id: "PE.1349" }).eq("id", contact_id);
  expect(await react(a.members.agent.client, "👍")).toBe(200);
  expect(provider.calls.at(-1)!.body).toMatchObject({ recipient: "PE.1349", type: "reaction" });
  expect(provider.calls.at(-1)!.body).not.toHaveProperty("to");

  await admin.from("contacts").update({ wa_user_id: null }).eq("id", contact_id);
  expect(await react(a.members.agent.client, "👍")).toBe(400);
});
