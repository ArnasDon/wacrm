// Borrar un contacto no deja filas, textos ni archivos suyos (PRIV-003).
// Storage va simulado: en la base se prueba qué archivos se pueden borrar.
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { DELETE as deleteConversation } from "@/app/api/conversations/[id]/route";
import { drainJobs } from "@/lib/jobs";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { admin, createChat, createCompany, dropCompany, inRollback, must, type Company } from "@/test/db/harness";

import { DELETE_MEDIA_JOB } from "./delete-media";

const session = vi.hoisted(() => ({ client: null as unknown, after: [] as Array<() => Promise<void>> }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (run: () => Promise<void>) => void session.after.push(run),
}));

let a: Company;
let b: Company;
const removed: string[] = [];
let storageError: Error | null = null;

beforeAll(async () => {
  a = await createCompany("borrar-a");
  b = await createCompany("borrar-b");
  vi.spyOn(supabaseAdmin().storage, "from").mockImplementation(
    (bucket: string) =>
      ({
        remove: async (paths: string[]) => {
          if (storageError) return { data: null, error: storageError };
          removed.push(...paths.map((path) => `${bucket}/${path}`));
          return { data: [], error: null };
        },
      }) as never,
  );
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(async () => {
  removed.length = 0;
  storageError = null;
  session.after = [];
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await must(admin.from("background_jobs").delete().in("account_id", [a.accountId, b.accountId]).select("id"));
});

let seq = 0;
const unique = () => `${Date.now()}${++seq}`;
const fileOf = (company: Company, name = unique()) => `account-${company.accountId}/${name}.pdf`;
const urlOf = (path: string, bucket = "chat-media") => `http://x.test/storage/v1/object/public/${bucket}/${path}`;
const add = async (table: string, row: Record<string, unknown>) =>
  (await must(admin.from(table).insert(row).select("*").single())) as Record<string, string>;
const send = (conversationId: string, mediaUrl: string | null, text = "hola") =>
  add("messages", {
    conversation_id: conversationId, sender_type: "agent", content_type: "document",
    content_text: text, media_url: mediaUrl,
  });
/** Como lo hace la pantalla de contactos: con la sesión de la persona. */
const deleteContact = async (company: Company, id: string) => {
  const { error } = await company.members.agent.client.from("contacts").delete().eq("id", id);
  expect(error).toBeNull();
  expect(await must(admin.from("contacts").select("id").eq("id", id))).toEqual([]);
};
const job = (company: Company, kind: string, payload: unknown, rest: Record<string, unknown> = {}) =>
  add("background_jobs", { account_id: company.accountId, kind, payload, ...rest });
const jobs = (company: Company) =>
  must(admin.from("background_jobs").select("*").eq("account_id", company.accountId).order("id"));
const clean = () => drainJobs({ kinds: [DELETE_MEDIA_JOB] });

/** Tablas de la empresa donde aparece un texto, en cualquier columna. */
async function tablesWith(text: string): Promise<string[]> {
  return inRollback(async (db) => {
    const { rows } = await db.query<{ name: string }>(
      "SELECT quote_ident(relname) AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY 1",
    );
    const found: string[] = [];
    for (const { name } of rows) {
      const hit = await db.query(`SELECT 1 FROM ${name} t WHERE strpos(t::text, $1) > 0 LIMIT 1`, [text]);
      if (hit.rowCount) found.push(name);
    }
    return found;
  });
}

/** Un contacto con rastro en todas las tablas que hablan de él. */
async function fullContact(company: Company, mark: string) {
  const { contactId, conversationId, phone } = await createChat(company);
  const own = { account_id: company.accountId };
  const authored = { ...own, user_id: company.ownerId };
  await must(admin.from("contacts").update({ name: mark, email: `${mark}@x.test` }).eq("id", contactId).select("id"));
  const message = await send(conversationId, urlOf(fileOf(company, mark)), mark);

  await add("contact_notes", { ...authored, contact_id: contactId, note_text: mark });
  await add("contact_tasks", { ...own, contact_id: contactId, title: mark, due_at: new Date().toISOString() });
  await add("ai_contact_memory", {
    ...own, contact_id: contactId, kind: "interest", value: mark, source: "manual",
    expires_at: new Date(Date.now() + 86_400_000).toISOString(),
  });
  await add("ai_conversation_summaries", {
    conversation_id: conversationId, note_text: mark, source_version: 1, source_fingerprint: "x",
  });
  await add("attribution_events", { ...own, contact_id: contactId, source: "meta_ads", headline: mark, raw: { mark } });
  await add("message_reactions", {
    conversation_id: conversationId, message_id: message.id, actor_type: "customer", actor_id: contactId, emoji: "👍",
  });
  await add("notifications", { ...authored, contact_id: contactId, type: "task_due", title: mark, body: phone, data: { mark } });
  await add("whatsapp_call_grants", {
    ...own, phone_number_id: company.line, recipient: phone, provider_message_id: mark, granted: true,
    occurred_at: new Date().toISOString(),
  });

  const pipeline = await add("pipelines", { ...authored, name: "ventas" });
  const stage = await add("pipeline_stages", { pipeline_id: pipeline.id, name: "nuevo", position: 0 });
  const deal = await add("deals", {
    ...authored, pipeline_id: pipeline.id, stage_id: stage.id, contact_id: contactId, conversation_id: conversationId,
    title: `Pedido de ${mark} (+${phone})`, notes: `Llamar a ${mark}`, value: 350,
  });

  const flow = await add("flows", { ...authored, name: "f", trigger_type: "manual" });
  await add("flow_runs", {
    ...authored, flow_id: flow.id, contact_id: contactId, conversation_id: conversationId, status: "completed", vars: { mark },
  });
  const automation = await add("automations", { ...authored, name: "a", trigger_type: "new_message_received" });
  await add("automation_pending_executions", {
    ...authored, automation_id: automation.id, contact_id: contactId, next_step_position: 0,
    run_at: new Date(Date.now() + 86_400_000).toISOString(), status: "pending", context: { mark },
  });
  const broadcast = await add("broadcasts", { ...authored, name: "c", template_name: "promo", status: "paused" });
  const recipient = await add("broadcast_recipients", {
    broadcast_id: broadcast.id, contact_id: contactId, status: "pending", send_params: { to: phone, params: [mark] },
  });
  return { contactId, conversationId, phone, dealId: deal.id, recipientId: recipient.id };
}

describe("borrar un contacto", () => {
  test("no queda su nombre ni su teléfono en ninguna tabla", async () => {
    const mark = `Persona${unique()}`;
    const it = await fullContact(a, mark);
    const entry = (message: Record<string, unknown>, wa_id: string) => ({
      accountId: a.accountId,
      change: { field: "messages", value: { contacts: [{ wa_id, profile: { name: mark } }], messages: [message] } },
    });
    await job(a, "whatsapp.delivery", [entry({ id: "w1", from: it.phone, text: { body: mark } }, it.phone)], { status: "failed" });
    await job(a, "whatsapp.message", { type: "message", message: { id: "w2", from: it.phone, text: { body: mark } } }, { order_key: it.phone });
    await job(a, "whatsapp.message", {}, { order_key: it.phone, dedupe_key: "w3", status: "done" });
    await job(a, "whatsapp.status", [{ type: "status", status: { id: "w4", recipient_id: it.phone, errors: [{ title: mark }] } }]);
    await job(a, "whatsapp.call", { type: "call", callId: "c", change: { value: { calls: [{ id: "c", from: it.phone, to: "1" }] } } });
    await job(a, "whatsapp.turn", { conversationId: it.conversationId, contactId: it.contactId, message: { from: it.phone, text: { body: mark } } });
    await job(a, "message.save", { id: "m", conversation_id: it.conversationId, content_text: mark });
    await job(a, "webhook.deliver", { endpointId: "e", payload: JSON.stringify({ data: { contact_id: it.contactId, text: mark } }) });

    await deleteContact(a, it.contactId);
    await clean();

    expect(await tablesWith(mark)).toEqual([]);
    expect(await tablesWith(it.phone)).toEqual([]);
    expect(removed).toEqual([`chat-media/${fileOf(a, mark)}`]);
    // No se repite un mensaje ya recibido si Meta lo vuelve a entregar.
    expect(await jobs(a)).toContainEqual(expect.objectContaining({ dedupe_key: "w3", status: "done" }));
  });

  test("el negocio conserva importe, etapa y lo que no es de la persona en el título", async () => {
    const mark = `Persona${unique()}`;
    const it = await fullContact(a, mark);
    await deleteContact(a, it.contactId);
    const deal = await must(admin.from("deals").select("*").eq("id", it.dealId).single());
    expect(deal).toMatchObject({
      value: 350, status: "open", contact_id: null, notes: null,
      title: "Pedido de [contacto eliminado] ([contacto eliminado])",
    });
  });

  test("una campaña en curso ya no le envía", async () => {
    const it = await fullContact(a, `Persona${unique()}`);
    await deleteContact(a, it.contactId);
    expect(await must(admin.from("broadcast_recipients").select("*").eq("id", it.recipientId).single())).toMatchObject({
      status: "skipped", outcome_code: "contact_deleted", send_params: null, contact_id: null,
    });
  });

  test("lo de otras personas y otras empresas queda igual", async () => {
    const [ana, luis, ajeno] = [await createChat(a), await createChat(a), await createChat(b)];
    const value = (phone: string, body: string) => ({
      accountId: a.accountId,
      change: { field: "messages", value: { contacts: [{ wa_id: phone }], messages: [{ id: body, from: phone, text: { body } }] } },
    });
    const shared = {
      accountId: a.accountId,
      change: {
        field: "messages",
        value: {
          contacts: [{ wa_id: ana.phone }, { wa_id: luis.phone }],
          messages: [{ id: "1", from: ana.phone, text: { body: "de Ana" } }, { id: "2", from: luis.phone, text: { body: "de Luis" } }],
          statuses: [{ id: "3", recipient_id: luis.phone }],
        },
      },
    };
    await job(a, "whatsapp.delivery", [value(ana.phone, "solo Ana"), shared]);
    await job(a, "whatsapp.message", { type: "message", message: { from: luis.phone } }, { order_key: luis.phone });
    await job(b, "whatsapp.message", { type: "message", message: { from: ana.phone } }, { order_key: ana.phone });

    await deleteContact(a, ana.contactId);

    const [delivery, other] = await jobs(a);
    expect(JSON.stringify(delivery.payload)).not.toContain(ana.phone);
    expect(delivery.payload[1].change.value).toEqual({
      contacts: [{ wa_id: luis.phone }],
      messages: [{ id: "2", from: luis.phone, text: { body: "de Luis" } }],
      statuses: [{ id: "3", recipient_id: luis.phone }],
    });
    expect(other.payload).toEqual({ type: "message", message: { from: luis.phone } });
    expect(await jobs(b)).toHaveLength(1);
    expect(await must(admin.from("contacts").select("id").in("id", [luis.contactId, ajeno.contactId]))).toHaveLength(2);
  });

  test("su baja de campañas sigue valiendo si vuelve a entrar con el mismo número", async () => {
    const optOut = (contact: string) =>
      must(admin.rpc("set_broadcast_opt_out", { p_account: a.accountId, p_contact: contact, p_opted_out: true, p_source: "manual" }));
    const first = await createChat(a);
    await optOut(first.contactId);
    // Se dio de baja con un número y después cambió a otro.
    const second = await createChat(a);
    const newPhone = `${second.phone}1`;
    await optOut(second.contactId);
    await must(admin.from("contacts").update({ phone: newPhone }).eq("id", second.contactId).select("id"));

    await deleteContact(a, first.contactId);
    await deleteContact(a, second.contactId);

    const again = [await createChat(a, first.phone), await createChat(a, newPhone)].map((chat) => chat.contactId);
    const out = await must(a.members.owner.client.rpc("broadcast_opted_out_contacts"));
    expect((out as unknown as Array<{ id: string }>).map((row) => row.id)).toEqual(expect.arrayContaining(again));
  });

  test("quien escribe sin mostrar su número se reconoce por su id de WhatsApp", async () => {
    const unit = (from_user_id: string) => ({ type: "message", message: { from_user_id, text: { body: "hola" } } });
    const rest = await inRollback(async (db) => {
      const { rows } = await db.query(
        "SELECT public.without_person($1::jsonb, ARRAY['PE.77']) AS own, public.without_person($2::jsonb, ARRAY['PE.77']) AS other",
        [JSON.stringify(unit("PE.77")), JSON.stringify(unit("PE.778"))],
      );
      return rows[0];
    });
    expect(rest).toEqual({ own: null, other: unit("PE.778") });
  });

  test("los estados y los cambios de id también lo nombran", async () => {
    for (const unit of [
      { type: "status", status: { id: "w1", recipient_user_id: "PE.77" } },
      { type: "message", message: { type: "system", system: { user_id: "PE.78", previous_user_id: "PE.77" } } },
    ]) {
      const rest = await inRollback(async (db) =>
        (await db.query("SELECT public.without_person($1::jsonb, ARRAY['PE.77']) AS own", [JSON.stringify(unit)])).rows[0]);
      expect(JSON.stringify(rest)).not.toContain("PE.77");
    }
  });

  test("una baja ya retirada no guarda el número", async () => {
    const { contactId, phone } = await createChat(a);
    for (const p_opted_out of [true, false]) {
      await must(admin.rpc("set_broadcast_opt_out", { p_account: a.accountId, p_contact: contactId, p_opted_out, p_source: "manual" }));
    }
    await deleteContact(a, contactId);
    expect(await tablesWith(phone)).toEqual([]);
  });

  test("borrar la empresa entera sigue funcionando", async () => {
    const other = await createCompany("entera");
    await fullContact(other, `Persona${unique()}`);
    const { error } = await admin.from("accounts").delete().eq("id", other.accountId);
    expect(error).toBeNull();
    await dropCompany(other);
  });

  test("toda tabla que sobrevive al contacto está revisada", async () => {
    // Al añadir una, decide qué se vacía en `clear_contact_traces` (085).
    const survivors = await inRollback(async (db) => {
      const { rows } = await db.query<{ name: string }>(`
        WITH RECURSIVE gone(id) AS (
          SELECT 'public.contacts'::regclass::oid
          UNION
          SELECT c.conrelid FROM pg_constraint c JOIN gone g ON c.confrelid = g.id WHERE c.contype = 'f' AND c.confdeltype = 'c'
        )
        SELECT DISTINCT c.conrelid::regclass::text AS name FROM pg_constraint c JOIN gone g ON c.confrelid = g.id
        WHERE c.contype = 'f' AND c.confdeltype <> 'c' AND c.conrelid NOT IN (SELECT id FROM gone) ORDER BY 1`);
      return rows.map((row) => row.name);
    });
    expect(survivors).toEqual([
      "ai_usage_log", // consumo, sin contenido
      "automation_logs", // pasos y resultado, sin lo que escribió el cliente
      "automation_pending_executions",
      "broadcast_opt_outs",
      "broadcast_recipients",
      "deals",
      "flow_runs",
    ]);
  });
});

describe("archivos", () => {
  test("solo se borran los que no usa nadie más", async () => {
    const [ana, luis] = [await createChat(a), await createChat(a)];
    const files = {
      propio: fileOf(a), compartido: fileOf(a), plantilla: fileOf(a), campana: fileOf(a), rapida: fileOf(a),
      flujo: fileOf(a), automatizacion: fileOf(a), pendiente: fileOf(a),
    };
    for (const path of Object.values(files)) await send(ana.conversationId, urlOf(path));
    // Repetido, de otra empresa, de otro almacén y de Meta: nada que añadir.
    await send(ana.conversationId, `${urlOf(files.propio)}?download=1`);
    await send(ana.conversationId, urlOf(fileOf(b)));
    await send(ana.conversationId, urlOf(fileOf(a), "flow-media"));
    await send(ana.conversationId, "/api/whatsapp/media/123");

    const authored = { account_id: a.accountId, user_id: a.ownerId };
    await send(luis.conversationId, urlOf(files.compartido));
    await add("message_templates", {
      ...authored, name: `t${unique()}`, body_text: "x", language: "es", category: "Utility", header_media_url: urlOf(files.plantilla),
    });
    await add("broadcasts", { ...authored, name: "c", template_name: "x", header_media_url: urlOf(files.campana) });
    await add("quick_replies", { ...authored, title: "r", kind: "text", content_text: urlOf(files.rapida) });
    const flow = await add("flows", { ...authored, name: "f", trigger_type: "manual" });
    await add("flow_nodes", { flow_id: flow.id, node_key: "n", node_type: "send_media", config: { media_url: urlOf(files.flujo) } });
    const automation = await add("automations", { ...authored, name: "a", trigger_type: "new_message_received" });
    await add("automation_steps", {
      automation_id: automation.id, step_type: "send_message", position: 0, step_config: { url: urlOf(files.automatizacion) },
    });
    await job(a, "message.save", { conversation_id: luis.conversationId, media_url: urlOf(files.pendiente) }, {
      run_at: new Date(Date.now() + 86_400_000).toISOString(),
    });

    await deleteContact(a, ana.contactId);
    await clean();

    expect(removed).toEqual([`chat-media/${files.propio}`]);
  });

  test("con más de mil adjuntos no queda ninguno", async () => {
    const { contactId, conversationId } = await createChat(a);
    const paths = Array.from({ length: 1203 }, () => fileOf(a));
    const rows = paths.map((path) => ({
      conversation_id: conversationId, sender_type: "agent", content_type: "image", media_url: urlOf(path),
    }));
    for (let at = 0; at < rows.length; at += 500) await must(admin.from("messages").insert(rows.slice(at, at + 500)).select("id"));
    await deleteContact(a, contactId);
    await clean();
    expect(removed.sort()).toEqual(paths.map((path) => `chat-media/${path}`).sort());
  });

  test("si Storage falla, el contacto se borra y los archivos quedan anotados para repetir", async () => {
    const { contactId, conversationId } = await createChat(a);
    const path = fileOf(a, `informe-${unique()}-ñ`);
    await send(conversationId, encodeURI(urlOf(path)));
    storageError = new Error("storage is down");
    await deleteContact(a, contactId);

    await clean();
    expect(removed).toEqual([]);
    expect(await jobs(a)).toMatchObject([{ kind: DELETE_MEDIA_JOB, status: "pending", attempts: 1, last_error: expect.stringContaining("storage is down") }]);

    storageError = null;
    await must(admin.from("background_jobs").update({ run_at: new Date(Date.now() - 1000).toISOString() }).eq("account_id", a.accountId).select("id"));
    await clean();
    expect(removed).toEqual([`chat-media/${path}`]);
    expect(await jobs(a)).toMatchObject([{ status: "done", payload: {} }]);
  });

  test("si el borrado se deshace, no se borra ningún archivo", async () => {
    const { contactId, conversationId } = await createChat(a);
    await send(conversationId, urlOf(fileOf(a)));
    await inRollback((db) => db.query("DELETE FROM contacts WHERE id = $1", [contactId]));
    await clean();
    expect(removed).toEqual([]);
    expect(await jobs(a)).toEqual([]);
  });

  test("borrar solo la conversación limpia sus archivos y lo pendiente", async () => {
    const { contactId, conversationId } = await createChat(a);
    const path = fileOf(a);
    await send(conversationId, urlOf(path));
    await job(a, "message.save", { conversation_id: conversationId, content_text: "tarde" });
    session.client = a.members.owner.client;
    const response = await deleteConversation(new Request("http://localhost", { method: "DELETE" }), {
      params: Promise.resolve({ id: conversationId }),
    });
    expect(response.status).toBe(200);
    for (const run of session.after) await run();
    expect(removed).toEqual([`chat-media/${path}`]);
    expect((await jobs(a)).map((row) => row.kind)).toEqual([DELETE_MEDIA_JOB]);
    expect(await must(admin.from("contacts").select("id").eq("id", contactId))).toHaveLength(1);
  });
});
