// Contenido de las exportaciones, contra la base (PRIV-009, BE-006).
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import { GET as exportContacts } from "@/app/api/contacts/export/route";
import { GET as exportFull } from "@/app/api/export/full/route";
import { admin, createChat, createCompany, createContacts, dropCompany, inRollback, must, type Company } from "@/test/db/harness";

import { NOT_EXPORTED } from "./full";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

type Json = Record<string, unknown>;
type Line = Json & { contact: { id: string }; conversation: { messages: Json[] } | null };

let a: Company;
let b: Company;
beforeAll(async () => {
  a = await createCompany("export-a");
  b = await createCompany("export-b");
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});

const add = async (table: string, row: Json) =>
  (await must(admin.from(table).insert(row).select("*").single())) as Record<string, string>;

const download = (company: Company, query = "") => {
  session.client = company.members.owner.client;
  return exportFull(new Request(`http://localhost/api/export/full${query}`));
};
const linesOf = async (response: Response) =>
  (await response.text()).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as Line);

/** Una fila en cada tabla del contacto, cada una con su propia marca. */
async function fullContact(company: Company) {
  const { contactId, conversationId, phone } = await createChat(company);
  const own = { account_id: company.accountId };
  const authored = { ...own, user_id: company.ownerId };
  const about = { contact_id: contactId };
  const mark = (table: string) => `en-${table}-${contactId}`;
  const now = new Date().toISOString();

  const tag = await add("tags", { ...authored, name: mark("contact_tags"), color: "#5E6AD2" });
  await add("contact_tags", { ...about, tag_id: tag.id });
  const field = await add("custom_fields", { ...authored, field_name: `dni-${contactId}`, field_type: "text" });
  await add("contact_custom_values", { ...about, custom_field_id: field.id, value: mark("contact_custom_values") });
  const pipeline = await add("pipelines", { ...authored, name: "ventas" });
  const stage = await add("pipeline_stages", { pipeline_id: pipeline.id, name: "nuevo", position: 0 });
  await add("deals", {
    ...authored, ...about, pipeline_id: pipeline.id, stage_id: stage.id, value: 350, title: "venta", notes: mark("deals"),
  });
  await add("contact_notes", { ...authored, ...about, note_text: mark("contact_notes") });
  await add("contact_tasks", { ...own, ...about, title: mark("contact_tasks"), due_at: now });
  await add("ai_contact_memory", {
    ...own, ...about, kind: "interest", value: mark("ai_contact_memory"), source: "manual", expires_at: now,
  });
  await add("ai_conversation_summaries", {
    conversation_id: conversationId, note_text: mark("ai_conversation_summaries"), source_version: 1, source_fingerprint: "x",
  });
  await add("attribution_events", { ...own, ...about, source: "meta_ads", headline: mark("attribution_events") });
  const consent = await add("call_transcription_consents", {
    ...own, ...about, granted: true, evidence_source: "manual", evidence_reference: mark("call_transcription_consents"),
    purpose: "transcripción", recorded_by: company.ownerId, valid_until: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const call = await add("call_sessions", {
    ...own, ...about, conversation_id: conversationId, wa_call_id: `c-${contactId}`, status: "ended",
    offer_sdp: "SDP-OFERTA", answer_sdp: "SDP-RESPUESTA", outgoing_sdp_answer: "SDP-SALIDA",
  });
  await add("call_transcripts", {
    ...own, call_session_id: call.id, consent_id: consent.id, state: "available", transcript_text: mark("call_transcripts"),
    media_digest: "HUELLA-AUDIO",
  });
  const broadcast = await add("broadcasts", { ...authored, name: mark("broadcast_recipients"), template_name: "promo" });
  await add("broadcast_recipients", { ...about, broadcast_id: broadcast.id, status: "sent" });
  await add("broadcast_opt_outs", { ...own, ...about, phone_normalized: phone, source: "keyword" });
  const flow = await add("flows", { ...authored, name: "f", trigger_type: "manual" });
  await add("flow_runs", {
    ...authored, ...about, flow_id: flow.id, conversation_id: conversationId, status: "completed", vars: { r: mark("flow_runs") },
  });
  const message = await add("messages", {
    conversation_id: conversationId, sender_type: "customer", content_type: "text", content_text: mark("messages"),
  });
  await add("message_reactions", {
    conversation_id: conversationId, message_id: message.id, actor_type: "customer", actor_id: contactId, emoji: mark("message_reactions"),
  });
  const tables = [
    "contact_tags", "contact_custom_values", "deals", "contact_notes", "contact_tasks", "ai_contact_memory",
    "ai_conversation_summaries", "attribution_events", "call_transcription_consents", "call_sessions", "call_transcripts",
    "broadcast_recipients", "flow_runs", "messages", "message_reactions",
  ];
  const marks: Record<string, string> = Object.fromEntries(tables.map((table) => [table, mark(table)]));
  marks.call_sessions = call.id;
  return { contactId, phone, marks };
}

describe("exportación completa", () => {
  test("un contacto sale con todo lo suyo y nada de otra empresa", async () => {
    const mine = await fullContact(a);
    const theirs = await fullContact(b);
    const userId = `PE.${Date.now()}`;
    await must(admin.from("contacts").update({ wa_user_id: userId }).eq("id", mine.contactId).select("id"));
    const response = await download(a);
    expect(response.status).toBe(200);
    const text = await response.text();
    for (const [table, mark] of Object.entries(mine.marks)) expect(text, table).toContain(mark);
    expect(text).not.toContain(theirs.contactId);

    const line = text.trim().split("\n").map((l) => JSON.parse(l) as Line).find((l) => l.contact?.id === mine.contactId);
    expect(line).toMatchObject({
      contact: { phone: mine.phone, wa_user_id: userId, name: "Cliente sintético" },
      tags: [{ name: mine.marks.contact_tags, color: "#5E6AD2" }],
      custom_fields: [{ field_name: `dni-${mine.contactId}`, field_type: "text", value: mine.marks.contact_custom_values }],
      deals: [{ title: "venta", value: 350, pipeline_name: "ventas", stage_name: "nuevo" }],
      campaign_opt_outs: [{ source: "keyword", revoked_at: null }],
      conversation: { messages: [{ content_text: mine.marks.messages, reactions: [{ emoji: mine.marks.message_reactions }] }] },
    });
  });

  test("no lleva credenciales ni datos técnicos de las llamadas", async () => {
    await fullContact(a);
    const response = await download(a);
    const text = await response.text();
    expect(text).not.toMatch(/SDP-|HUELLA-AUDIO/);
    const keys = new Set<string>();
    JSON.parse(`[${text.trim().split("\n").join(",")}]`, function (key, value) {
      keys.add(key);
      return value;
    });
    expect([...keys].filter((key) => /token|secret|password|api_key|hash|sdp|digest|encrypted/i.test(key))).toEqual([]);
  });

  test("toda tabla que habla de un contacto va en el archivo o explica por qué no", async () => {
    const { marks } = await fullContact(a);
    const tables = await inRollback(async (db) => {
      const { rows } = await db.query<{ name: string }>(`
        SELECT DISTINCT c.relname AS name FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND NOT a.attisdropped
          AND a.attname IN ('contact_id', 'conversation_id', 'call_session_id') ORDER BY 1`);
      return rows.map((row) => row.name);
    });
    const known = [...Object.keys(marks), ...Object.keys(NOT_EXPORTED), "conversations", "broadcast_opt_outs"];
    expect(tables.filter((table) => !known.includes(table)), "añádela a src/lib/export/full.ts").toEqual([]);
    expect(Object.keys(NOT_EXPORTED).filter((table) => !tables.includes(table))).toEqual([]);
  });

  test("una conversación larga sale entera y en orden", async () => {
    const { contactId, conversationId } = await createChat(a);
    const total = 2345;
    const start = Date.now() - total * 1000;
    const rows = Array.from({ length: total }, (_, i) => ({
      conversation_id: conversationId, sender_type: "customer", content_type: "text", content_text: `m${i}`,
      created_at: new Date(start + i * 1000).toISOString(),
    }));
    for (let at = 0; at < total; at += 500) await must(admin.from("messages").insert(rows.slice(at, at + 500)).select("id"));
    const [line] = await linesOf(await download(a, `?contact=${contactId}`));
    expect(line.conversation!.messages.map((message) => message.content_text)).toEqual(rows.map((row) => row.content_text));
  });

  test("se puede pedir una sola persona, y no la de otra empresa", async () => {
    const { contactId } = await fullContact(a);
    const lines = await linesOf(await download(a, `?contact=${contactId}`));
    expect(lines.map((line) => line.contact.id)).toEqual([contactId]);
    const other = await createChat(b);
    expect((await download(a, `?contact=${other.contactId}`)).status).toBe(404);
    expect((await download(a, "?contact=nada")).status).toBe(404);
  });

  test("incluye lo que la empresa conserva de contactos ya borrados", async () => {
    const { contactId, phone } = await fullContact(b);
    await must(admin.from("contacts").delete().eq("id", contactId).select("id"));
    const last = (await linesOf(await download(b))).at(-1)!;
    expect(last).toMatchObject({
      without_contact: {
        campaign_opt_outs: expect.arrayContaining([expect.objectContaining({ phone_normalized: phone })]),
        deals: expect.arrayContaining([expect.objectContaining({ title: "venta", notes: null, pipeline_name: "ventas" })]),
      },
    });
  });
});

describe("muchos contactos", () => {
  let many: Company;
  beforeAll(async () => {
    many = await createCompany("export-many");
    await createContacts(many, 1203);
  });
  afterAll(() => dropCompany(many));

  test("las dos exportaciones los traen todos, una vez", async () => {
    const lines = await linesOf(await download(many));
    expect(new Set(lines.map((line) => line.contact.id)).size).toBe(1203);
    expect(lines).toHaveLength(1203);

    session.client = many.members.owner.client;
    const csv = await (await exportContacts()).text();
    const rows = csv.split("\n");
    expect(rows[0]).toBe('"phone","name","email","company","tags","source","origin_campaign","created_at"');
    expect(new Set(rows.slice(1)).size).toBe(1203);
    const audit = await must(
      admin.from("audit_log").select("details").eq("account_id", many.accountId).eq("action", "contacts.exported"),
    );
    expect(audit).toEqual([{ details: { rows: 1203 } }]);
  });

  test("con el cliente parado no se sigue leyendo la base", async () => {
    const reads = vi.spyOn(globalThis, "fetch");
    const reader = (await download(many)).body!.getReader();
    await reader.read();
    await new Promise((resolve) => setTimeout(resolve, 500));
    const batches = reads.mock.calls.filter(([url]) => /\/contacts\?/.test(String(url)));
    reads.mockRestore();
    // De 25 lotes: unos 64 KB para quien lee y otros tantos preparados.
    expect(batches.length).toBeLessThan(15);
    await reader.cancel();
  });
});
