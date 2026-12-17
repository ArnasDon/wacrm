// La automatización y la bandeja mandan a Meta la misma plantilla (QUAL-001).
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { drainJobs } from "@/lib/jobs";
import { sendMessageToConversation } from "@/lib/whatsapp/send-message";
import { admin, createChat, createCompany, dropCompany, must, provider, type Company } from "@/test/db/harness";

import { engineSendTemplate, engineSendText } from "./meta-send";

let a: Company;
let chat: Awaited<ReturnType<typeof createChat>>;
beforeAll(async () => {
  a = await createCompany("engine-send");
  await must(
    admin.from("message_templates").insert({
      account_id: a.accountId, user_id: a.ownerId, name: "promo", language: "es", status: "APPROVED",
      body_text: "Hola {{1}}", header_type: "image", header_media_url: "https://example.invalid/a.png",
    }).select("id"),
  );
});
afterAll(() => dropCompany(a));
beforeEach(async () => {
  provider.reset();
  chat = await createChat(a);
});

const target = () => ({ accountId: a.accountId, userId: a.ownerId, conversationId: chat.conversationId, contactId: chat.contactId });
const stored = () =>
  must(admin.from("messages").select("sender_type, content_text, template_name, message_id").eq("conversation_id", chat.conversationId));

test("una plantilla con imagen sale igual desde la automatización y desde la bandeja", async () => {
  await engineSendTemplate({ ...target(), templateName: "promo", language: "es", params: ["Ana"] });
  await sendMessageToConversation(admin, a.accountId, {
    conversationId: chat.conversationId, messageType: "template", templateName: "promo", templateLanguage: "es",
    templateParams: ["Ana"],
  });
  const [engine, inbox] = provider.sentTo(chat.phone);
  expect(engine.template.components.map((c: { type: string }) => c.type)).toEqual(["header", "body"]);
  expect(engine.template).toEqual(inbox.template);
});

describe("un mensaje que Meta aceptó no se pierde si la base falla al guardarlo", () => {
  test("se guarda después y no se envía otra vez", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    provider.dbFail = (url, init) => url.includes("/rest/v1/messages") && init?.method === "POST";
    const { whatsapp_message_id } = await engineSendText({ ...target(), text: "aviso" });
    expect(await stored()).toEqual([]);

    provider.dbFail = undefined;
    await must(
      admin.from("background_jobs").update({ run_at: new Date(0).toISOString() })
        .eq("account_id", a.accountId).eq("kind", "message.save").select("id"),
    );
    await drainJobs({ kinds: ["message.save"] });
    expect(await stored()).toEqual([
      { sender_type: "bot", content_text: "aviso", template_name: null, message_id: whatsapp_message_id },
    ]);
    expect(provider.sentTo(chat.phone)).toHaveLength(1);
    vi.restoreAllMocks();
  });
});
