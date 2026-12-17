// UI-004, migración 077: los avisos de asignación guardan su tipo y sus datos,
// y siguen llevando un título y un cuerpo completos para la aplicación
// desplegada antes de esta entrega, que solo lee esas dos columnas.
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { createCompany, dropCompany, inRollback, type Company } from "@/test/db/harness";

let company: Company;
beforeAll(async () => {
  company = await createCompany("avisos");
});
afterAll(() => dropCompany(company));

const ENGLISH = /assigned you|New (conversation|deal)|Someone|Untitled|a contact/;

type Db = Parameters<Parameters<typeof inRollback>[0]>[0];

async function seedChat(db: Db) {
  const { accountId, ownerId } = company;
  const contact = await db.query(
    "insert into contacts (account_id, user_id, phone, name) values ($1, $2, '51900000001', 'Rosa Quispe') returning id",
    [accountId, ownerId],
  );
  return contact.rows[0].id as string;
}

describe("asignación de una conversación", () => {
  test("el aviso se entiende sin la aplicación nueva y trae sus datos", async () => {
    const row = await inRollback(async (db, as) => {
      const contactId = await seedChat(db);
      await db.query("update profiles set full_name = 'Lucía Demo' where user_id = $1", [company.ownerId]);
      await as(company.ownerId);
      await db.query(
        "insert into conversations (account_id, user_id, contact_id, assigned_agent_id) values ($1, $2, $3, $4)",
        [company.accountId, company.ownerId, contactId, company.members.agent.userId],
      );
      await db.query("reset role");
      return (await db.query(
        "select type, title, body, data, read_at from notifications where user_id = $1",
        [company.members.agent.userId],
      )).rows[0];
    });

    // Lo que lee la aplicación anterior: texto completo y en español.
    expect(row.title).toBeTruthy();
    expect(row.body).toContain("Lucía Demo");
    expect(row.body).toContain("Rosa Quispe");
    expect(`${row.title} ${row.body}`).not.toMatch(ENGLISH);
    // Lo que redacta la aplicación nueva en el idioma de la pantalla.
    expect(row.data).toEqual({ actor_name: "Lucía Demo", contact_name: "Rosa Quispe" });
  });

  test("la persona avisada sigue pudiendo marcarlo como leído y nada más", async () => {
    await inRollback(async (db, as) => {
      const contactId = await seedChat(db);
      await as(company.ownerId);
      await db.query(
        "insert into conversations (account_id, user_id, contact_id, assigned_agent_id) values ($1, $2, $3, $4)",
        [company.accountId, company.ownerId, contactId, company.members.agent.userId],
      );
      await as(company.members.agent.userId);
      const read = await db.query("update notifications set read_at = now() where user_id = $1", [company.members.agent.userId]);
      expect(read.rowCount).toBe(1);
      await expect(db.query("update notifications set data = '{}'")).rejects.toThrow(/permission denied/);
    });
  });
});

describe("asignación de un negocio", () => {
  test("lleva el título del negocio y el contacto", async () => {
    const row = await inRollback(async (db, as) => {
      const contactId = await seedChat(db);
      const pipeline = (await db.query(
        "insert into pipelines (account_id, user_id, name) values ($1, $2, 'Ventas') returning id",
        [company.accountId, company.ownerId],
      )).rows[0].id;
      const stage = (await db.query(
        "insert into pipeline_stages (pipeline_id, name, position) values ($1, 'Nuevo', 0) returning id",
        [pipeline],
      )).rows[0].id;
      const assignee = (await db.query("select id from profiles where user_id = $1", [company.members.agent.userId])).rows[0].id;
      await as(company.ownerId);
      await db.query(
        "insert into deals (account_id, user_id, pipeline_id, stage_id, contact_id, title, assigned_to) values ($1, $2, $3, $4, $5, 'Pedido mayorista', $6)",
        [company.accountId, company.ownerId, pipeline, stage, contactId, assignee],
      );
      await db.query("reset role");
      return (await db.query(
        "select type, title, body, data from notifications where user_id = $1 and type = 'deal_assigned'",
        [company.members.agent.userId],
      )).rows[0];
    });

    expect(`${row.title} ${row.body}`).not.toMatch(ENGLISH);
    expect(row.body).toContain("Pedido mayorista");
    expect(row.data).toMatchObject({ contact_name: "Rosa Quispe", deal_title: "Pedido mayorista" });
  });

  test("sin título, el texto sigue completo", async () => {
    const row = await inRollback(async (db) => {
      const contactId = await seedChat(db);
      const pipeline = (await db.query(
        "insert into pipelines (account_id, user_id, name) values ($1, $2, 'Ventas') returning id",
        [company.accountId, company.ownerId],
      )).rows[0].id;
      const stage = (await db.query(
        "insert into pipeline_stages (pipeline_id, name, position) values ($1, 'Nuevo', 0) returning id",
        [pipeline],
      )).rows[0].id;
      const assignee = (await db.query("select id from profiles where user_id = $1", [company.members.agent.userId])).rows[0].id;
      await db.query(
        "insert into deals (account_id, user_id, pipeline_id, stage_id, contact_id, title, assigned_to) values ($1, $2, $3, $4, $5, '', $6)",
        [company.accountId, company.ownerId, pipeline, stage, contactId, assignee],
      );
      return (await db.query(
        "select title, body, data from notifications where user_id = $1 and type = 'deal_assigned'",
        [company.members.agent.userId],
      )).rows[0];
    });
    expect(`${row.title} ${row.body}`).not.toMatch(ENGLISH);
    expect(row.data).not.toHaveProperty("deal_title");
  });
});

describe("avisos anteriores", () => {
  test("el relleno de `data` lee el texto antiguo y no cambia título ni cuerpo", async () => {
    // Sin su BEGIN/COMMIT: la prueba siempre revierte.
    const migration = (await import("node:fs")).readFileSync(
      `${process.cwd()}/supabase/migrations/077_notification_texts.sql`, "utf8",
    ).replace(/^(BEGIN|COMMIT);$/gm, "");
    const row = await inRollback(async (db) => {
      const contactId = await seedChat(db);
      await db.query(
        `insert into notifications (account_id, user_id, type, contact_id, title, body)
         values ($1, $2, 'conversation_assigned', $3, 'New conversation assigned', 'Ana Ruiz assigned you a conversation with Rosa Quispe'),
                ($1, $2, 'conversation_assigned', $3, 'New conversation assigned', 'Someone assigned you a conversation with a contact')`,
        [company.accountId, company.members.agent.userId, contactId],
      );
      await db.query(migration); // idempotente: la segunda pasada no estropea nada
      return (await db.query(
        "select title, body, data from notifications where user_id = $1 and title = 'New conversation assigned' order by body",
        [company.members.agent.userId],
      )).rows;
    });
    expect(row).toEqual([
      { title: "New conversation assigned", body: "Ana Ruiz assigned you a conversation with Rosa Quispe",
        data: { actor_name: "Ana Ruiz", contact_name: "Rosa Quispe" } },
      { title: "New conversation assigned", body: "Someone assigned you a conversation with a contact", data: {} },
    ]);
  });
});
