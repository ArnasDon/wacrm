// Repetir una petición devuelve el mismo mensaje (API-005).
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { admin, createApiKey, createChat, createCompany, dropCompany, must, provider, type Company } from "@/test/db/harness";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

import { POST as sendFromInbox } from "@/app/api/whatsapp/send/route";
import { MetaTimeoutError } from "@/lib/whatsapp/meta-api-request";
import { POST } from "./route";

let a: Company;
let key: string;
let chat: Awaited<ReturnType<typeof createChat>>;
beforeAll(async () => {
  a = await createCompany("idem");
  key = await createApiKey(a, ["messages:send"]);
});
afterAll(() => dropCompany(a));
beforeEach(async () => {
  provider.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  chat = await createChat(a);
});

const api = async (idempotencyKey: string | null, text = "hola") => {
  const response = await POST(
    new Request("http://localhost/api/v1/messages", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}) },
      body: JSON.stringify({ to: `+${chat.phone}`, text }),
    }),
  );
  return { status: response.status, body: await response.json() };
};
const inbox = async (idempotencyKey: string) => {
  session.client = a.members.agent.client;
  const response = await sendFromInbox(
    new Request("http://localhost/api/whatsapp/send", {
      method: "POST",
      body: JSON.stringify({
        conversation_id: chat.conversationId, message_type: "text", content_text: "hola", idempotency_key: idempotencyKey,
      }),
    }),
  );
  return { status: response.status, body: await response.json() };
};
const saved = () => must(admin.from("messages").select("id, message_id").eq("conversation_id", chat.conversationId));
const rejection = () => Response.json({ error: { message: "Invalid parameter", code: 100 } }, { status: 400 });

describe.each([
  ["API", api, 201],
  ["bandeja", inbox, 200],
])("%s", (_name, send, created) => {
  test("la misma clave da la misma respuesta y un solo mensaje, también a la vez", async () => {
    const id = crypto.randomUUID();
    const answers = await Promise.all([send(id), send(id), send(id)]);
    answers.push(await send(id));
    expect(answers[0].status).toBe(created);
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    expect(provider.sentTo(chat.phone)).toHaveLength(1);
    expect(await saved()).toHaveLength(1);
  });

  test("otra clave es otro mensaje", async () => {
    await send(crypto.randomUUID());
    await send(crypto.randomUUID());
    expect(provider.sentTo(chat.phone)).toHaveLength(2);
  });

  test("lo que Meta rechazó se puede volver a intentar con la misma clave", async () => {
    const id = crypto.randomUUID();
    provider.meta = rejection;
    expect((await send(id)).status).toBe(502);
    provider.meta = undefined;
    expect((await send(id)).status).toBe(created);
    expect(await saved()).toHaveLength(1);
  });

  test("un resultado incierto no se vuelve a enviar", async () => {
    const id = crypto.randomUUID();
    provider.meta = () => {
      throw new MetaTimeoutError("send", 15);
    };
    expect((await send(id)).status).toBe(504);
    provider.meta = undefined;
    expect((await send(id)).status).toBe(504);
    expect(provider.sentTo(chat.phone)).toHaveLength(1);
  });

  test("si la base falla al guardar, se responde con el mensaje y queda en espera", async () => {
    const id = crypto.randomUUID();
    provider.dbFail = (url, init) => url.includes("/rest/v1/messages") && init?.method === "POST";
    const answer = await send(id);
    expect(answer.status).toBe(created);
    expect(JSON.stringify(answer.body)).toContain("wamid.");
    provider.dbFail = undefined;
    expect(await send(id)).toEqual(answer);
    expect(provider.sentTo(chat.phone)).toHaveLength(1);
  });
});

test("una clave no sirve para otro contenido", async () => {
  const id = crypto.randomUUID();
  await api(id);
  const other = await api(id, "otro texto");
  expect(other).toMatchObject({ status: 422, body: { error: { code: "idempotency_key_reused" } } });
  expect(provider.sentTo(chat.phone)).toHaveLength(1);
});

test("si el proceso murió tras guardar el mensaje, repetir lo encuentra; si no llegó a saberse, no se reenvía", async () => {
  const id = crypto.randomUUID();
  const first = await api(id);
  const orphan = (patch = {}) =>
    must(
      admin.from("send_requests")
        .update({
          status: "sending", response: null, response_status: null, whatsapp_message_id: null,
          created_at: new Date(Date.now() - 600_000).toISOString(), ...patch,
        })
        .eq("account_id", a.accountId).eq("idempotency_key", id).select("id"),
    );
  await orphan();
  const again = await api(id);
  expect(again.body.data).toMatchObject({
    message_id: first.body.data.message_id, whatsapp_message_id: first.body.data.whatsapp_message_id,
  });

  await must(admin.from("messages").delete().eq("id", first.body.data.message_id).select("id"));
  await orphan();
  expect((await api(id)).status).toBe(504);
  expect(provider.sentTo(chat.phone)).toHaveLength(1);
});

test("sin clave cada petición es un envío, como antes", async () => {
  await api(null);
  await api(null);
  expect(provider.sentTo(chat.phone)).toHaveLength(2);
});

test("ningún miembro ve el registro de peticiones", async () => {
  for (const { client } of Object.values(a.members)) {
    expect((await client.from("send_requests").select("id")).error?.code).toBe("42501");
  }
});
