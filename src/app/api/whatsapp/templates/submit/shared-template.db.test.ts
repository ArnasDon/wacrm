// Una plantilla es de la empresa, no de quien la creó (COV-008).
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { admin, createCompany, dropCompany, must, provider, type Company } from "@/test/db/harness";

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
