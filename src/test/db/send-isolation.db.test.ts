import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

import { sendMessageToConversation, SendMessageError } from "@/lib/whatsapp/send-message";

import { admin, createChat, createCompany, dropCompany, must, provider, type Company } from "./harness";

// Con la clave de servicio no hay RLS: lo único que separa a las empresas es el
// filtro por cuenta que lleva la consulta (TEST-004). Un doble en memoria no lo ve.

let a: Company;
let b: Company;
let chat: Awaited<ReturnType<typeof createChat>>;
beforeAll(async () => {
  a = await createCompany("send-a");
  b = await createCompany("send-b");
  chat = await createChat(a);
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(() => provider.reset());

const send = (accountId: string) =>
  sendMessageToConversation(admin, accountId, {
    conversationId: chat.conversationId,
    messageType: "text",
    contentText: "hola",
  });

test("la empresa dueña de la conversación envía y queda guardado", async () => {
  await send(a.accountId);
  expect(provider.sentTo(chat.phone)).toHaveLength(1);
  const rows = await must(admin.from("messages").select("content_text").eq("conversation_id", chat.conversationId));
  expect(rows).toEqual([{ content_text: "hola" }]);
});

test("otra empresa no puede enviar por una conversación ajena", async () => {
  const before = await must(admin.from("messages").select("id").eq("conversation_id", chat.conversationId));
  await expect(send(b.accountId)).rejects.toBeInstanceOf(SendMessageError);
  expect(provider.calls).toEqual([]);
  const after = await must(admin.from("messages").select("id").eq("conversation_id", chat.conversationId));
  expect(after).toHaveLength(before.length);
});
