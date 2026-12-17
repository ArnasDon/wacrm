import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import {
  admin, createChat, createCompany, dropCompany, must, provider, type Company, type Member,
} from "@/test/db/harness";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

import { DELETE, GET, PATCH } from "./[id]/route";
import { POST as duplicate } from "./[id]/duplicate/route";
import { GET as cron } from "./cron/route";
import { POST as trigger } from "./engine/route";

let a: Company;
let b: Company;
beforeAll(async () => {
  a = await createCompany("a");
  b = await createCompany("b");
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(() => provider.reset());

const as = (member: Member) => {
  session.client = member.client;
};
const json = (method: string, body: unknown) =>
  new Request("http://localhost/api", { method, body: JSON.stringify(body) });
const at = (id: string) => ({ params: Promise.resolve({ id }) });

const AFTER_WAIT = [
  { step_type: "wait", step_config: { amount: 1, unit: "minutes" } },
  { step_type: "send_message", step_config: { text: "Hola" } },
];

async function automation(
  company: Company,
  author: string,
  steps: Array<{ step_type: string; step_config: unknown }> = [
    { step_type: "send_message", step_config: { text: "Hola" } },
  ],
  fields: Record<string, unknown> = {},
) {
  const row = await must(
    admin.from("automations").insert({
      account_id: company.accountId, user_id: author, name: "Bienvenida",
      trigger_type: "new_message_received", trigger_config: {}, is_active: false, ...fields,
    }).select("id").single(),
  );
  await must(
    admin.from("automation_steps").insert(
      steps.map((step, position) => ({ ...step, automation_id: row.id, position })),
    ).select("id"),
  );
  return row.id as string;
}
const stored = (id: string) =>
  must(admin.from("automations").select("name, is_active, account_id").eq("id", id));

describe("las automatizaciones pertenecen a la empresa", () => {
  test("quien deja la empresa recibe 404 en todas las operaciones", async () => {
    const company = await createCompany("leaver");
    try {
      const author = company.members.admin;
      const id = await automation(company, author.userId);
      await must(
        company.members.owner.client.rpc("remove_account_member", { p_user_id: author.userId }),
      );

      as(author);
      const statuses = [
        (await GET(json("POST", {}), at(id))).status,
        (await PATCH(json("PATCH", { name: "Otra" }), at(id))).status,
        (await PATCH(json("PATCH", { is_active: true }), at(id))).status,
        (await duplicate(json("POST", {}), at(id))).status,
        (await DELETE(json("DELETE", {}), at(id))).status,
      ];
      expect(statuses).toEqual([404, 404, 404, 404, 404]);
      expect(await stored(id)).toEqual([
        { name: "Bienvenida", is_active: false, account_id: company.accountId },
      ]);
      expect(
        await must(admin.from("automations").select("id").eq("account_id", company.accountId)),
      ).toHaveLength(1);
    } finally {
      await dropCompany(company);
    }
  });

  test("otra empresa recibe 404", async () => {
    const id = await automation(a, a.ownerId);
    as(b.members.owner);
    expect((await GET(json("POST", {}), at(id))).status).toBe(404);
    expect((await DELETE(json("DELETE", {}), at(id))).status).toBe(404);
    expect(await stored(id)).toHaveLength(1);
  });

  test("un compañero abre, edita, activa, duplica y borra lo compartido", async () => {
    const id = await automation(a, a.ownerId);
    as(a.members.agent);

    const opened = await GET(json("POST", {}), at(id));
    expect(opened.status).toBe(200);
    expect((await opened.json()).steps).toHaveLength(1);

    expect((await PATCH(json("PATCH", { name: "Editada", is_active: true }), at(id))).status).toBe(200);
    expect(await stored(id)).toEqual([
      { name: "Editada", is_active: true, account_id: a.accountId },
    ]);

    const copied = await duplicate(json("POST", {}), at(id));
    expect(copied.status).toBe(201);
    const { automation: copy } = await copied.json();
    expect(copy).toMatchObject({
      account_id: a.accountId, user_id: a.members.agent.userId, is_active: false,
    });

    for (const target of [id, copy.id]) {
      expect((await DELETE(json("DELETE", {}), at(target))).status).toBe(200);
      expect(await stored(target)).toEqual([]);
    }
  });

  test("un visor consulta pero no modifica", async () => {
    const id = await automation(a, a.ownerId);
    as(a.members.viewer);
    expect((await GET(json("POST", {}), at(id))).status).toBe(200);
    expect((await PATCH(json("PATCH", { name: "Otra" }), at(id))).status).toBe(403);
    expect((await DELETE(json("DELETE", {}), at(id))).status).toBe(403);
  });

  test("borrar algo que no existe responde 404", async () => {
    as(a.members.owner);
    expect((await DELETE(json("DELETE", {}), at(randomUUID()))).status).toBe(404);
  });

  test("editar pasos exige el permiso de cada paso, sea quien sea el autor", async () => {
    const id = await automation(a, a.ownerId);
    await must(
      admin.from("workspace_role_permissions").insert({
        account_id: a.accountId, role: "agent", permission: "contacts.write", allowed: false,
      }).select(),
    );
    try {
      as(a.members.agent);
      const steps = [{ step_type: "update_contact_field", step_config: { field: "name", value: "x" } }];
      expect((await PATCH(json("PATCH", { steps }), at(id))).status).toBe(403);
      as(a.members.admin);
      expect((await PATCH(json("PATCH", { steps }), at(id))).status).toBe(200);
    } finally {
      await admin.from("workspace_role_permissions").delete().eq("account_id", a.accountId);
    }
  });
});

describe("el disparo manual solo usa conversaciones propias", () => {
  const fire = (contactId: string, conversationId: unknown) =>
    trigger(json("POST", {
      trigger_type: "new_message_received",
      contact_id: contactId,
      context: { conversation_id: conversationId },
    }));
  const conversation = (id: string) =>
    must(admin.from("conversations").select("last_message_text").eq("id", id).single());
  const messages = (id: string) =>
    must(admin.from("messages").select("content_text").eq("conversation_id", id));

  // Cada forma de envío guarda el mensaje por su cuenta.
  const SENDS = [
    { step_type: "send_message", step_config: { text: "Hola" } },
    {
      step_type: "send_buttons",
      step_config: { kind: "buttons", body: "Elige", buttons: [{ id: "si", title: "Sí" }] },
    },
  ];

  test.each(SENDS)("$step_type: conversación de otra empresa, 404 y ningún envío", async (step) => {
    const own = await createChat(a);
    const foreign = await createChat(b);
    const id = await automation(a, a.ownerId, [step], { is_active: true });
    as(a.members.agent);

    expect((await fire(own.contactId, foreign.conversationId)).status).toBe(404);
    expect(provider.calls).toEqual([]);
    expect(await messages(foreign.conversationId)).toEqual([]);
    expect((await conversation(foreign.conversationId)).last_message_text).toBeNull();

    expect((await fire(own.contactId, own.conversationId)).status).toBe(200);
    expect(provider.sentTo(own.phone)).toHaveLength(1);
    expect(await messages(own.conversationId)).toHaveLength(1);
    await admin.from("automations").delete().eq("id", id);
  });

  test("la conversación de otro contacto, inexistente o mal escrita tampoco vale", async () => {
    const own = await createChat(a);
    const other = await createChat(a);
    const id = await automation(a, a.ownerId, undefined, { is_active: true });
    as(a.members.agent);
    for (const target of [other.conversationId, randomUUID(), "no-es-un-id", 7]) {
      expect((await fire(own.contactId, target)).status).toBe(404);
    }
    expect(provider.calls).toEqual([]);
    await admin.from("automations").delete().eq("id", id);
  });

  test("una espera guardada con una conversación ajena no envía", async () => {
    const own = await createChat(a);
    const foreign = await createChat(b);
    const id = await automation(a, a.ownerId, AFTER_WAIT, { is_active: true });
    await pending(id, own.contactId, { conversation_id: foreign.conversationId });
    // El trabajo falla, y la tarea lo dice.
    await runCron(500);
    expect(provider.calls).toEqual([]);
    expect(await messages(foreign.conversationId)).toEqual([]);
    await admin.from("automations").delete().eq("id", id);
  });
});

test("si el chat se borró durante la espera, envía por el chat actual del contacto", async () => {
  const chat = await createChat(a);
  const id = await automation(a, a.ownerId, AFTER_WAIT, { is_active: true });
  await pending(id, chat.contactId, { conversation_id: chat.conversationId });
  await must(admin.from("conversations").delete().eq("id", chat.conversationId).select("id"));
  const current = await must(
    admin.from("conversations")
      .insert({ account_id: a.accountId, user_id: a.ownerId, contact_id: chat.contactId })
      .select("id").single(),
  );
  await runCron();
  expect(provider.sentTo(chat.phone)).toHaveLength(1);
  const saved = await must(admin.from("messages").select("id").eq("conversation_id", current.id));
  expect(saved).toHaveLength(1);
  await admin.from("automations").delete().eq("id", id);
});

async function pending(automationId: string, contactId: string, context = {}) {
  const row = await must(
    admin.from("automation_pending_executions").insert({
      automation_id: automationId, account_id: a.accountId, user_id: a.ownerId,
      contact_id: contactId, next_step_position: 1, context, status: "pending",
      run_at: new Date(Date.now() - 1000).toISOString(),
    }).select("id").single(),
  );
  return row.id as string;
}
const runCron = async (status = 200) => {
  const response = await cron(
    new Request("http://localhost/api", { headers: { "x-cron-secret": "test-cron-secret" } }),
  );
  expect(response.status).toBe(status);
};

test("apagar una automatización detiene lo que esperaba", async () => {
  const chat = await createChat(a);
  const id = await automation(a, a.ownerId, AFTER_WAIT);
  const off = await pending(id, chat.contactId);
  await runCron();
  expect(provider.sentTo(chat.phone)).toEqual([]);
  const row = await must(
    admin.from("automation_pending_executions").select("status").eq("id", off).single(),
  );
  expect(["pending", "running"]).not.toContain(row.status);

  await admin.from("automations").update({ is_active: true }).eq("id", id);
  await pending(id, chat.contactId);
  await runCron();
  expect(provider.sentTo(chat.phone)).toHaveLength(1);
});
