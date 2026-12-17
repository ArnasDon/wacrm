// Un contacto tiene un solo chat, lo abra quien lo abra (QUAL-003).
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { admin, createChat, createCompany, dropCompany, must, type Company } from "@/test/db/harness";

import { findOrCreateConversation, resolveConversationByPhone } from "./resolve-conversation";

let a: Company;
beforeAll(async () => {
  a = await createCompany("conv");
});
afterAll(() => dropCompany(a));

const newContact = async (phone: string) =>
  (
    await must(
      admin
        .from("contacts")
        .insert({ account_id: a.accountId, user_id: a.ownerId, phone, name: "Cliente" })
        .select("id")
        .single(),
    )
  ).id as string;
const open = (contactId: string, company = a, db = admin) =>
  findOrCreateConversation(db, { accountId: company.accountId, contactId, userId: company.ownerId });

describe("findOrCreateConversation", () => {
  test("seis aperturas simultáneas terminan en un chat, creado una vez", async () => {
    const contactId = await newContact("51961220001");
    const results = await Promise.all(Array.from({ length: 6 }, () => open(contactId)));

    expect(new Set(results.map((r) => r.conversation.id)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await must(admin.from("conversations").select("id").eq("contact_id", contactId))).toHaveLength(1);
  });

  test("devuelve el chat que ya existe, con su persona asignada", async () => {
    const chat = await createChat(a);
    const agent = a.members.agent.userId;
    await must(
      admin.from("conversations").update({ assigned_agent_id: agent }).eq("id", chat.conversationId).select("id"),
    );
    expect(await open(chat.contactId)).toMatchObject({
      created: false,
      conversation: { id: chat.conversationId, assigned_agent_id: agent },
    });
  });

  test("sirve igual con la sesión de un agente", async () => {
    const contactId = await newContact("51961220002");
    const first = await open(contactId, a, a.members.agent.client);
    expect(first.created).toBe(true);
    expect(await open(contactId)).toMatchObject({ created: false, conversation: { id: first.conversation.id } });
  });

  test("quien solo puede leer recibe un error, no un chat a medias", async () => {
    const contactId = await newContact("51961220003");
    await expect(open(contactId, a, a.members.viewer.client)).rejects.toMatchObject({ code: "db_error", status: 500 });
    expect(await must(admin.from("conversations").select("id").eq("contact_id", contactId))).toEqual([]);
  });
});

test("seis envíos simultáneos a un número nuevo terminan en un contacto y un chat", async () => {
  const phone = "51961220009";
  const results = await Promise.all(
    Array.from({ length: 6 }, () => resolveConversationByPhone(admin, a.accountId, phone)),
  );
  expect(new Set(results.map((r) => `${r.contactId}/${r.conversationId}`)).size).toBe(1);
  expect(results.filter((r) => r.contactCreated)).toHaveLength(1);
});

describe("el nombre de un contacto al enviar a su teléfono (UPS-012)", () => {
  const nameOf = async (id: string) =>
    (await must(admin.from("contacts").select("name").eq("id", id).single())).name as string;
  const savedAs = async (phone: string, name: string) => {
    const id = await newContact(phone);
    await must(admin.from("contacts").update({ name }).eq("id", id).select("id"));
    return id;
  };

  test("un contacto con nombre propio lo conserva", async () => {
    const id = await savedAs("51961220021", "Marta Quispe");
    await resolveConversationByPhone(admin, a.accountId, "51961220021", "Otro nombre");
    expect(await nameOf(id)).toBe("Marta Quispe");
  });

  test("uno que lleva su propio teléfono como nombre recibe el nuevo", async () => {
    const id = await savedAs("51961220022", "+51 961 220 022");
    await resolveConversationByPhone(admin, a.accountId, "51961220022", "Luz Rojas");
    expect(await nameOf(id)).toBe("Luz Rojas");
  });

  test("uno nuevo nace con el nombre recibido", async () => {
    const result = await resolveConversationByPhone(admin, a.accountId, "51961220023", "Ana Díaz");
    expect(result.contactCreated).toBe(true);
    expect(await nameOf(result.contactId)).toBe("Ana Díaz");
  });
});
