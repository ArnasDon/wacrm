import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { admin, createChat, createCompany, dropCompany, must, provider, type Company } from "@/test/db/harness";

import { sendMessageToConversation, type SendMessageParams } from "./send-message";

let a: Company;
let chat: Awaited<ReturnType<typeof createChat>>;
beforeAll(async () => {
  a = await createCompany("send");
});
afterAll(() => dropCompany(a));
beforeEach(async () => {
  provider.reset();
  chat = await createChat(a);
});
afterEach(() => vi.restoreAllMocks());

/** Como la ruta de la bandeja: lee con la sesión de la persona. */
const sendAs = (role: "agent" | "supervisor", params: Partial<SendMessageParams> = {}) =>
  sendMessageToConversation(
    a.members[role].client,
    a.accountId,
    {
      conversationId: chat.conversationId,
      senderId: a.members[role].userId,
      messageType: "text",
      contentText: "hola",
      ...params,
    },
    admin,
  );
const saved = () =>
  must(
    admin.from("messages").select("sender_type, sender_id, content_type, content_text, status")
      .eq("conversation_id", chat.conversationId),
  );

describe("autoría de lo que envía el equipo (AUTHZ-005)", () => {
  test.each([
    ["texto", {}],
    ["plantilla", { messageType: "template", templateName: "saludo", contentText: null }],
    ["adjunto", { messageType: "image", mediaUrl: "https://example.invalid/a.png", contentText: null }],
    ["botones", {
      messageType: "interactive", contentText: null,
      interactivePayload: { kind: "buttons", body: "Elige", buttons: [{ id: "a", title: "A" }] },
    }],
  ] as Array<[string, Partial<SendMessageParams>]>)("%s: se envía y queda guardado a nombre de quien lo escribió", async (_name, params) => {
    await sendAs("agent", params);
    expect(provider.sentTo(chat.phone)).toHaveLength(1);
    expect(await saved()).toEqual([
      expect.objectContaining({ sender_type: "agent", sender_id: a.members.agent.userId, status: "sent" }),
    ]);
  });

  test("un supervisor también envía", async () => {
    await sendAs("supervisor");
    expect(await saved()).toEqual([expect.objectContaining({ sender_id: a.members.supervisor.userId })]);
  });

  test("lo que envía la API no tiene persona autora", async () => {
    await sendMessageToConversation(admin, a.accountId, {
      conversationId: chat.conversationId, messageType: "text", contentText: "aviso",
    });
    expect(await saved()).toEqual([expect.objectContaining({ sender_type: "agent", sender_id: null })]);
  });
});

describe("una persona responde mientras la IA prepara su respuesta (BIZ-004)", () => {
  beforeAll(() =>
    must(
      admin.from("ai_configs").insert({
        account_id: a.accountId, provider: "openai", model: "x", api_key: "x", is_active: true, auto_reply_enabled: true,
      }).select("id"),
    ),
  );

  const begin = async () =>
    (await must(
      admin.rpc("begin_ai_reply", {
        p_account: a.accountId, p_conversation: chat.conversationId, p_contact: chat.contactId,
        p_kind: "message", p_source: `wamid.${chat.conversationId}`, p_activity: new Date().toISOString(),
      }).single<{ dispatch_id: string }>(),
    )).dispatch_id;
  const reserve = async (dispatch: string) =>
    (await admin.rpc("reserve_ai_reply", {
      p_account: a.accountId, p_conversation: chat.conversationId, p_dispatch: dispatch, p_transfer: false,
    })).data;

  test("la respuesta automática se cancela antes de que Meta acepte el mensaje humano", async () => {
    const dispatch = await begin();
    let duringSend: unknown;
    provider.meta = async () => {
      duringSend = await reserve(dispatch);
      return undefined;
    };
    await sendAs("agent");
    expect(duringSend).toBe(false);
    expect(await reserve(dispatch)).toBe(false);
  });

  test("un envío de la API no cancela la respuesta automática", async () => {
    const dispatch = await begin();
    await sendMessageToConversation(admin, a.accountId, {
      conversationId: chat.conversationId, messageType: "text", contentText: "aviso",
    });
    expect(await reserve(dispatch)).toBe(true);
  });
});

test("si Meta no confirma a tiempo, pide comprobar el chat y no reintenta", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  provider.meta = () => {
    throw Object.assign(new Error("Meta did not answer within 15 seconds."), { outcomeUnknown: true });
  };
  await expect(sendAs("agent")).rejects.toMatchObject({
    code: "send_unconfirmed", status: 504, message: expect.stringMatching(/may have been delivered.*Check the chat/),
  });
  expect(provider.calls).toHaveLength(1);
  expect(await saved()).toEqual([]);
});

describe("los registros no llevan teléfono ni texto (PRIV-005)", () => {
  const logged = () => {
    const spies = (["log", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    return () => JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
  };

  test("al reintentar con otra forma del número", async () => {
    const output = logged();
    let attempts = 0;
    provider.meta = () =>
      ++attempts === 1
        ? Response.json({ error: { message: "(#131030) Recipient phone number not in allowed list", code: 131030 } }, { status: 400 })
        : undefined;
    await sendAs("agent");
    expect(attempts).toBeGreaterThan(1);
    expect(output()).not.toContain(chat.phone.slice(-8));
  });

  test("al fallar el guardado", async () => {
    const output = logged();
    provider.dbFail = (url, init) => url.includes("/rest/v1/messages") && init?.method === "POST";
    await expect(sendAs("agent", { contentText: "texto privado" })).resolves.toMatchObject({
      whatsappMessageId: expect.any(String),
    });
    expect(output()).toContain("XX000");
    expect(output()).not.toContain("texto privado");
  });
});
