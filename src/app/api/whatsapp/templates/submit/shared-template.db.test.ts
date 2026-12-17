// Una plantilla es de la empresa, no de quien la creó (COV-008).
import { readFileSync } from "node:fs";

import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { admin, createCompany, dropCompany, inRollback, must, provider, type Company } from "@/test/db/harness";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

import { POST } from "./route";

let a: Company;
beforeAll(async () => {
  a = await createCompany("tpl");
  await must(admin.from("whatsapp_config").update({ waba_id: "waba" }).eq("account_id", a.accountId).select("id"));
});
afterAll(() => dropCompany(a));
beforeEach(() => {
  provider.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const submit = async (role: "owner" | "admin", body_text: string) => {
  session.client = a.members[role].client;
  return POST(
    new Request("http://localhost/api/whatsapp/templates/submit", {
      method: "POST",
      body: JSON.stringify({ name: "promo", language: "es", category: "Marketing", body_text }),
    }),
  );
};
const rows = () =>
  must(admin.from("message_templates").select("body_text, status, meta_template_id").eq("account_id", a.accountId));

test("dos personas que crean la misma dejan una sola", async () => {
  provider.meta = () => Response.json({ id: "101", status: "APPROVED", category: "MARKETING" });
  expect((await submit("owner", "Hola")).status).toBe(200);
  expect((await submit("admin", "Hola a todos")).status).toBe(200);
  expect(await rows()).toEqual([{ body_text: "Hola a todos", status: "APPROVED", meta_template_id: "101" }]);
});

test("si Meta rechaza el nombre repetido, la que ya funcionaba queda igual", async () => {
  provider.meta = () => Response.json({ error: { message: "Name already exists", code: 100 } }, { status: 400 });
  expect((await submit("owner", "Otra cosa")).status).toBe(502);
  expect(await rows()).toEqual([{ body_text: "Hola a todos", status: "APPROVED", meta_template_id: "101" }]);
});

test("la 079 unifica las plantillas sin idioma con las de en_US, también entre empresas", async () => {
  const sql = readFileSync("supabase/migrations/079_server_campaigns.sql", "utf8");
  const section = sql.slice(sql.indexOf("-- 1. Plantillas\n"), sql.indexOf("-- 2. Campañas\n"));
  const b = await createCompany("tpl-b");
  try {
    const left = await inRollback(async (db) => {
      await db.query("drop index message_templates_account_name_language_key");
      const add = (company: Company, userId: string, name: string, language: string | null, status = "DRAFT") =>
        db.query(
          "insert into message_templates (account_id, user_id, name, language, status, body_text) values ($1, $2, $3, $4, $5, $3)",
          [company.accountId, userId, name, language, status],
        );
      await add(a, a.ownerId, "doble", null, "APPROVED");
      await add(a, a.ownerId, "doble", "en_US");
      await add(a, a.members.admin.userId, "doble", null);
      await add(a, a.ownerId, "sola", null);
      // La misma persona, en dos empresas: el índice por autor no admite dos en_US.
      await add(a, a.ownerId, "ajena", null);
      await add(b, a.ownerId, "ajena", "en_US");
      for (let run = 0; run < 2; run += 1) await db.query(section);
      const { rows: found } = await db.query(
        "select account_id = $1 as mine, name, language, status from message_templates where name in ('doble', 'sola', 'ajena') and account_id in ($1, $2) order by name, language",
        [a.accountId, b.accountId],
      );
      return found;
    });
    expect(left).toEqual([
      { mine: false, name: "ajena", language: "en_US", status: "DRAFT" },
      { mine: true, name: "ajena", language: null, status: "DRAFT" },
      { mine: true, name: "doble", language: "en_US", status: "APPROVED" },
      { mine: true, name: "sola", language: "en_US", status: "DRAFT" },
    ]);
  } finally {
    await dropCompany(b);
  }
});
