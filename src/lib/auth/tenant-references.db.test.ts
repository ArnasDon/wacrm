import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { admin, createChat, createCompany, dropCompany, must, type Company } from "@/test/db/harness";

// La matriz (supabase/tests/isolation_matrix.sql) prueba a las personas. Aquí,
// el servidor, que no pasa por RLS, y el trabajo normal del equipo.

type Row = Record<string, unknown>;
interface World {
  company: Company;
  ids: Record<string, string>;
}

const insert = async (table: string, row: Row) =>
  (await must(admin.from(table).insert(row).select("id").single<{ id: string }>())).id;

async function world(tag: string): Promise<World> {
  const company = await createCompany(tag);
  const { contactId, conversationId } = await createChat(company);
  const own = { account_id: company.accountId, user_id: company.ownerId };
  const account = { account_id: company.accountId };
  const pipeline = await insert("pipelines", { ...own, name: "x" });
  const adAccount = await insert("ad_accounts", { ...account, platform: "meta", external_id: tag, name: "x" });
  return {
    company,
    ids: {
      contact: contactId,
      conversation: conversationId,
      message: await insert("messages", { conversation_id: conversationId, sender_type: "customer", content_text: "x" }),
      tag: await insert("tags", { ...own, name: "x" }),
      field: await insert("custom_fields", { ...own, field_name: "x" }),
      pipeline,
      stage: await insert("pipeline_stages", { pipeline_id: pipeline, name: "x" }),
      broadcast: await insert("broadcasts", { ...own, name: "x", template_name: "x" }),
      adAccount,
      campaign: await insert("ad_campaigns", { ...account, ad_account_id: adAccount, external_id: tag, name: "x" }),
      document: await insert("ai_knowledge_documents", { ...account, title: "x", content: "x" }),
    },
  };
}

let a: World;
let b: World;
beforeAll(async () => {
  a = await world("ref-a");
  b = await world("ref-b");
});
afterAll(async () => {
  await dropCompany(a?.company);
  await dropCompany(b?.company);
});

const own = () => ({ account_id: a.company.accountId, user_id: a.company.ownerId });
const deal = () => ({ ...own(), title: "x", pipeline_id: a.ids.pipeline, stage_id: a.ids.stage });

describe("el servidor tampoco cruza empresas (AUTHZ-003, UPS-013)", () => {
  // [tabla, fila propia completa, columna, referencia]
  const cases: Array<[string, () => Row, string, string]> = [
    ["conversations", () => ({ ...own() }), "contact_id", "contact"],
    ["messages", () => ({ conversation_id: a.ids.conversation, sender_type: "agent" }), "reply_to_message_id", "message"],
    ["message_reactions", () => ({ message_id: a.ids.message, actor_type: "agent", emoji: "x" }), "conversation_id", "conversation"],
    ["contact_notes", () => ({ ...own(), note_text: "x" }), "contact_id", "contact"],
    ["contact_tags", () => ({ contact_id: a.ids.contact }), "tag_id", "tag"],
    ["contact_custom_values", () => ({ contact_id: a.ids.contact }), "custom_field_id", "field"],
    ["deals", deal, "contact_id", "contact"],
    ["deals", deal, "conversation_id", "conversation"],
    ["deals", deal, "pipeline_id", "pipeline"],
    ["deals", deal, "stage_id", "stage"],
    ["broadcast_recipients", () => ({ broadcast_id: a.ids.broadcast }), "contact_id", "contact"],
    ["ad_campaigns", () => ({ account_id: a.company.accountId, external_id: "y", name: "x" }), "ad_account_id", "adAccount"],
    ["ad_metrics_daily", () => ({ account_id: a.company.accountId, date: "2026-01-01" }), "campaign_id", "campaign"],
    ["tracked_links", () => ({ account_id: a.company.accountId, slug: `s${a.ids.tag}`, name: "x", source: "web", whatsapp_number: "1" }), "campaign_id", "campaign"],
    ["ai_knowledge_chunks", () => ({ account_id: a.company.accountId, content: "x" }), "document_id", "document"],
  ];

  test.each(cases.map(([table, row, column, kind]) => ({ table, row, column, kind })))("$table.$column: se rechaza lo ajeno y se acepta lo propio", async ({ table, row, column, kind }) => {
    const foreign = await admin.from(table).insert({ ...row(), [column]: b.ids[kind] });
    expect(foreign.error?.code).toBe("23503");
    // Una conversación por contacto: la propia ya existe.
    if (table === "conversations") return;
    const { data, error } = await admin.from(table).insert({ ...row(), [column]: a.ids[kind] }).select("id").single();
    expect(error).toBeNull();
    const moved = await admin.from(table).update({ [column]: b.ids[kind] }).eq("id", data!.id);
    expect(moved.error?.code).toBe("23503");
    await admin.from(table).delete().eq("id", data!.id);
  });

  test("un id inexistente y uno ajeno dan el mismo error", async () => {
    const attempt = async (contact: string) =>
      (await a.company.members.agent.client.from("deals").insert({ ...deal(), contact_id: contact })).error;
    expect(await attempt(b.ids.contact)).toEqual(await attempt(crypto.randomUUID()));
  });
});

describe("responsables (UPS-013)", () => {
  const assigned = async () =>
    (await must(admin.from("conversations").select("assigned_agent_id").eq("id", a.ids.conversation).single())).assigned_agent_id;

  test("una persona no asigna a alguien de otra empresa, que tampoco recibe aviso", async () => {
    const outsider = b.company.members.agent.userId;
    const { error } = await a.company.members.agent.client
      .from("conversations").update({ assigned_agent_id: outsider }).eq("id", a.ids.conversation);
    expect(error?.code).toBe("23503");
    expect(await must(admin.from("notifications").select("id").eq("user_id", outsider))).toEqual([]);
  });

  test("si un flujo o una automatización asigna a quien ya salió, el chat queda en la cola", async () => {
    const colleague = a.company.members.admin.userId;
    await must(admin.from("conversations").update({ assigned_agent_id: colleague }).eq("id", a.ids.conversation).select("id"));
    expect(await assigned()).toBe(colleague);
    const { error } = await admin
      .from("conversations").update({ assigned_agent_id: b.company.members.agent.userId, status: "pending" }).eq("id", a.ids.conversation);
    expect(error).toBeNull();
    expect(await assigned()).toBeNull();
  });
});

test("un agente asigna, anota, etiqueta y mueve negocios como antes", async () => {
  const { client, userId } = a.company.members.agent;
  const mine = { account_id: a.company.accountId, user_id: userId };
  const results = [
    await client.from("conversations").update({ assigned_agent_id: userId }).eq("id", a.ids.conversation).select("id"),
    await client.from("contact_notes").insert({ ...mine, contact_id: a.ids.contact, note_text: "x" }).select("id"),
    await client.from("contact_tags").insert({ contact_id: a.ids.contact, tag_id: a.ids.tag }).select("id"),
    await client.from("contact_custom_values").insert({ contact_id: a.ids.contact, custom_field_id: a.ids.field, value: "x" }).select("id"),
    await client.from("deals").insert({ ...deal(), user_id: userId, contact_id: a.ids.contact, conversation_id: a.ids.conversation }).select("id"),
    await client.from("deals").update({ title: "y", stage_id: a.ids.stage }).eq("account_id", a.company.accountId).select("id"),
  ];
  for (const { data, error } of results) expect([error, data?.length]).toEqual([null, 1]);
});
