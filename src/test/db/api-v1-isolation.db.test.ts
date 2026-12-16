import { afterAll, beforeAll, expect, test } from "vitest";

import { GET } from "@/app/api/v1/conversations/[id]/messages/route";

import { admin, createApiKey, createChat, createCompany, dropCompany, must, type Company } from "./harness";

// La API pública usa la clave de servicio: el aislamiento es el filtro por
// cuenta de cada consulta, no RLS (TEST-004).

let a: Company;
let b: Company;
let chat: Awaited<ReturnType<typeof createChat>>;
let keyA: string;
let keyB: string;

beforeAll(async () => {
  a = await createCompany("v1-a");
  b = await createCompany("v1-b");
  chat = await createChat(a);
  await must(
    admin
      .from("messages")
      .insert({
        conversation_id: chat.conversationId,
        sender_type: "agent",
        content_type: "text",
        content_text: "privado de A",
        status: "sent",
      })
      .select("id"),
  );
  keyA = await createApiKey(a);
  keyB = await createApiKey(b);
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});

const list = (key: string) =>
  GET(
    new Request(`http://localhost/api/v1/conversations/${chat.conversationId}/messages`, {
      headers: { authorization: `Bearer ${key}` },
    }),
    { params: Promise.resolve({ id: chat.conversationId }) },
  );

test("la clave de la empresa dueña lee los mensajes de su conversación", async () => {
  const res = await list(keyA);
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.data.map((m: { content_text?: string; text?: string }) => m.content_text ?? m.text)).toContain(
    "privado de A",
  );
});

test("la clave de otra empresa recibe 404 y ningún mensaje", async () => {
  const res = await list(keyB);
  expect(res.status).toBe(404);
  expect(JSON.stringify(await res.json())).not.toContain("privado de A");
});
