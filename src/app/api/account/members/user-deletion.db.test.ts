// Borrar una cuenta de acceso no se lleva datos de la empresa (PRIV-002).
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import { processWebhook } from "@/lib/whatsapp/webhook-processing";
import {
  admin,
  createCompany,
  dropCompany,
  inboundPayload,
  inRollback,
  must,
  textMessage,
  type Company,
} from "@/test/db/harness";

/**
 * Lo único que se borra con la persona: es suyo, no de la empresa. Una tabla
 * que no esté aquí debe guardar a su autor con ON DELETE SET NULL.
 */
const PERSONAL = [
  "call_agent_schedule",
  "member_presence",
  "notifications",
  "profiles",
  "web_push_subscriptions",
];

let company: Company;
beforeAll(async () => {
  company = await createCompany("baja");
});
afterAll(() => dropCompany(company));

describe("borrar un usuario", () => {
  test("solo arrastra sus datos personales, también a través de otras tablas", async () => {
    const reached = await inRollback(async (db) => {
      const { rows } = await db.query<{ name: string }>(`
        WITH RECURSIVE reached(id) AS (
          SELECT 'auth.users'::regclass::oid
          UNION
          SELECT c.conrelid FROM pg_constraint c JOIN reached r ON c.confrelid = r.id
          WHERE c.contype = 'f' AND c.confdeltype = 'c' AND c.connamespace = 'public'::regnamespace
        )
        SELECT c.relname AS name FROM reached JOIN pg_class c ON c.oid = reached.id
        WHERE c.relnamespace = 'public'::regnamespace ORDER BY 1`);
      return rows.map((row) => row.name);
    });
    expect(
      reached,
      "Una tabla se borraría con la cuenta de quien la creó: usa ON DELETE SET NULL, o añádela a PERSONAL si es un dato propio de la persona",
    ).toEqual(PERSONAL);
  });

  test("quien se queda sin autor admite no tenerlo", async () => {
    const stuck = await inRollback(async (db) => {
      const { rows } = await db.query(`
        SELECT c.conrelid::regclass || '.' || a.attname AS name
        FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
        WHERE c.contype = 'f' AND c.confdeltype = 'n' AND a.attnotnull
          AND c.confrelid IN ('auth.users'::regclass, 'public.profiles'::regclass)`);
      return rows;
    });
    expect(stuck).toEqual([]);
  });

  test("la empresa conserva todo lo que esa persona creó", async () => {
    const author = company.members.admin.userId;
    const { before, after, authored } = await inRollback(async (db) => {
      const tables = await seedAs(db, author);
      const count = async (column: string, value: string) => {
        const counts: Record<string, number> = {};
        for (const table of tables) {
          const { rows } = await db.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`, [value]);
          counts[table] = rows[0].n;
        }
        return counts;
      };
      const before = await count("account_id", company.accountId);
      await db.query("DELETE FROM auth.users WHERE id = $1", [author]);
      return {
        before,
        after: await count("account_id", company.accountId),
        authored: await count("user_id", author),
      };
    });
    expect(Object.values(before).every((n) => n > 0)).toBe(true);
    expect(after).toEqual(before);
    expect(Object.values(authored).every((n) => n === 0)).toBe(true);
  });
});

test("los mensajes siguen entrando cuando ya no existe quien conectó WhatsApp", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const other = await createCompany("linea");
  try {
    await must(
      admin.from("whatsapp_config").update({ user_id: other.members.admin.userId })
        .eq("account_id", other.accountId).select("id"),
    );
    const { error } = await admin.auth.admin.deleteUser(other.members.admin.userId);
    expect(error).toBeNull();

    const phone = `5198${String(Date.now()).slice(-7)}`;
    await processWebhook(inboundPayload(other, textMessage(phone, "hola")) as never);

    const contact = await must(
      admin.from("contacts").select("user_id, conversations(messages(content_text))")
        .eq("account_id", other.accountId).eq("phone_normalized", phone).single(),
    );
    // Firma la empresa, no quien ya no existe.
    expect(contact.user_id).toBe(other.ownerId);
    expect(JSON.stringify(contact)).toContain('"content_text":"hola"');
  } finally {
    await dropCompany(other);
  }
});

/** Una fila de cada tabla de la empresa que guarda quién la creó. */
async function seedAs(db: Client, author: string): Promise<string[]> {
  const base = { account_id: company.accountId, user_id: author };
  const tables = new Set<string>(["whatsapp_config"]);
  const add = async (table: string, row: Record<string, unknown>): Promise<string> => {
    const all = { ...base, ...row };
    const names = Object.keys(all);
    const { rows } = await db.query(
      `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
      Object.values(all),
    );
    tables.add(table);
    return rows[0].id;
  };
  await db.query("UPDATE whatsapp_config SET user_id = $1 WHERE account_id = $2", [author, company.accountId]);

  const contact_id = await add("contacts", { phone: "51900000001", name: "Ana" });
  const conversation_id = await add("conversations", { contact_id });
  await add("contact_notes", { contact_id, note_text: "nota" });
  await add("tags", { name: "vip", color: "#5E6AD2" });
  await add("custom_fields", { field_name: "dni", field_type: "text" });
  await add("message_templates", { name: "promo", body_text: "hola", language: "es", category: "Utility" });
  await add("quick_replies", { title: "saludo", content_text: "hola" });
  await add("broadcasts", { name: "campaña", template_name: "promo" });

  const pipeline_id = await add("pipelines", { name: "ventas" });
  const stage = await db.query(
    "INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1, 'nuevo', 0) RETURNING id",
    [pipeline_id],
  );
  await add("deals", { pipeline_id, stage_id: stage.rows[0].id, contact_id, conversation_id, title: "venta" });

  const automation_id = await add("automations", { name: "a", trigger_type: "new_message_received" });
  const log_id = await add("automation_logs", { automation_id, contact_id, trigger_event: "x", status: "success" });
  await add("automation_pending_executions", {
    automation_id, contact_id, log_id, next_step_position: 0, run_at: new Date(), status: "pending",
  });
  const flow_id = await add("flows", { name: "f", trigger_type: "manual" });
  await add("flow_runs", { flow_id, contact_id, conversation_id, status: "completed" });
  return [...tables];
}
