// Quien se da de baja no recibe campañas por ninguna vía y sigue teniendo
// conversación (PRIV-010).
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { admin, createApiKey, createChat, createCompany, dropCompany, must, provider, ROLES, type Company } from "@/test/db/harness";

const session = vi.hoisted(() => ({ client: null as unknown }));
const background = vi.hoisted(() => ({ tasks: [] as Array<() => Promise<unknown>> }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => Promise<unknown>) => void background.tasks.push(task),
}));

import { POST as postApi } from "@/app/api/v1/broadcasts/route";
import { POST as postBatch } from "@/app/api/whatsapp/broadcast/route";
import { POST as postCampaign } from "@/app/api/whatsapp/broadcast/campaigns/route";
import { sendMessageToConversation } from "@/lib/whatsapp/send-message";
import { campaignPace } from "@/lib/whatsapp/broadcast-core";
import { handleOptOutKeyword, isOptOutText, DEFAULT_OPT_OUT_KEYWORDS } from "@/lib/whatsapp/broadcast-core-opt-out";
import { GET, POST, PUT } from "./route";

let a: Company;
let b: Company;
let apiKey: string;
beforeAll(async () => {
  a = await createCompany("optout");
  b = await createCompany("optout-b");
  apiKey = await createApiKey(a, ["broadcasts:send"]);
  campaignPace.perSecond = 10_000;
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
let chat: Awaited<ReturnType<typeof createChat>>;
let other: Awaited<ReturnType<typeof createChat>>;
beforeEach(async () => {
  provider.reset();
  background.tasks = [];
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await must(admin.from("contacts").delete().eq("account_id", a.accountId).select("id"));
  session.client = a.members.admin.client;
  chat = await createChat(a);
  other = await createChat(a);
});

const json = (method: string, body: unknown, headers = {}) =>
  new Request("http://localhost/x", { method, headers, body: JSON.stringify(body) });
const runBackground = async () => {
  while (background.tasks.length) await background.tasks.shift()!();
};
const say = (text: string, accountId = a.accountId) =>
  handleOptOutKeyword({ accountId, contactId: chat.contactId, text });

describe("palabras", () => {
  test.each(["BAJA", "¡Baja!", "  stop. ", "Unsubscribe", "수신거부"])("«%s» da de baja", (text) => {
    expect(isOptOutText(text, DEFAULT_OPT_OUT_KEYWORDS)).toBe(true);
  });
  test.each(["¿Hay baja de precio?", "bajo", "no stop", "", "👍"])("«%s» no", (text) => {
    expect(isOptOutText(text, DEFAULT_OPT_OUT_KEYWORDS)).toBe(false);
  });
});

describe("una persona de baja no recibe la campaña", () => {
  beforeEach(async () => {
    expect(await say("Baja")).toBe(true);
  });

  test("desde el panel", async () => {
    const response = await postCampaign(json("POST", { name: "Julio", template_name: "promo", audience: { type: "all" } }));
    expect(await response.json()).toMatchObject({ total_recipients: 1 });
    await runBackground();
    expect(provider.sentTo(chat.phone)).toHaveLength(0);
    expect(provider.sentTo(other.phone)).toHaveLength(1);
  });

  test("desde la API, aunque el contacto se haya vuelto a crear", async () => {
    await must(admin.from("contacts").delete().eq("id", chat.contactId).select("id"));
    const response = await postApi(
      json("POST", { template_name: "promo", recipients: [{ to: `+${chat.phone}` }, { to: `+${other.phone}` }] }, {
        authorization: `Bearer ${apiKey}`,
      }),
    );
    const { data } = await response.json();
    await runBackground();
    expect(provider.sentTo(chat.phone)).toHaveLength(0);
    expect(provider.sentTo(other.phone)).toHaveLength(1);
    const rows = await must(admin.from("broadcast_recipients").select("status, outcome_code").eq("broadcast_id", data.broadcast_id));
    expect(rows).toContainEqual({ status: "skipped", outcome_code: "opted_out" });
  });

  test("por lotes, como las pestañas antiguas", async () => {
    await postBatch(json("POST", { recipients: [{ phone: chat.phone }], template_name: "promo" }));
    expect(provider.calls).toHaveLength(0);
  });

  test("pero los mensajes del chat sí le llegan", async () => {
    await sendMessageToConversation(admin, a.accountId, { conversationId: chat.conversationId, messageType: "text", contentText: "hola" });
    expect(provider.sentTo(chat.phone)).toHaveLength(1);
  });
});

test("una baja pedida con la campaña en marcha vale para quien aún no la recibió", async () => {
  await postCampaign(json("POST", { name: "Julio", template_name: "promo", audience: { type: "all" } }));
  await say("stop");
  await runBackground();
  expect(provider.sentTo(chat.phone)).toHaveLength(0);
  expect(provider.sentTo(other.phone)).toHaveLength(1);
});

test("cada empresa elige sus palabras", async () => {
  expect((await PUT(json("PUT", { keywords: ["Ya no", "ya NO!", ""] }))).status).toBe(200);
  expect(await (await GET(new Request("http://localhost/x"))).json()).toMatchObject({ keywords: ["Ya no"] });
  expect(await say("baja")).toBe(false);
  expect(await say("¡ya no!")).toBe(true);
  expect((await PUT(json("PUT", { keywords: null }))).status).toBe(200);
  expect(await say("baja")).toBe(true);
});

test("el equipo da de baja y vuelve a incluir, y queda el registro", async () => {
  session.client = a.members.agent.client;
  const set = (opted_out: boolean) => POST(json("POST", { contact_id: chat.contactId, opted_out }));
  expect((await set(true)).status).toBe(200);
  expect(await must(a.members.agent.client.rpc("broadcast_opted_out_contacts"))).toEqual([{ id: chat.contactId }]);
  expect((await set(false)).status).toBe(200);
  expect(await must(a.members.agent.client.rpc("broadcast_opted_out_contacts"))).toEqual([]);
  const [row] = await must(admin.from("broadcast_opt_outs").select("*").eq("contact_id", chat.contactId));
  expect(row).toMatchObject({ source: "manual", created_by: a.members.agent.userId, revoked_by: a.members.agent.userId });
});

test("nadie cambia ni ve las bajas de otra empresa, ni las escribe sin pasar por el servidor", async () => {
  await say("baja");
  session.client = b.members.admin.client;
  expect((await POST(json("POST", { contact_id: chat.contactId, opted_out: false }))).status).toBe(404);
  expect(await must(b.members.admin.client.from("broadcast_opt_outs").select("id"))).toEqual([]);
  for (const role of ROLES) {
    const { client } = a.members[role];
    expect((await client.from("broadcast_opt_outs").delete().eq("contact_id", chat.contactId)).error?.code).toBe("42501");
    expect((await client.from("broadcast_settings").insert({ account_id: a.accountId })).error?.code).toBe("42501");
  }
  session.client = a.members.viewer.client;
  expect((await POST(json("POST", { contact_id: chat.contactId, opted_out: false }))).status).toBe(403);
});
