import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { anonClient, admin, createCompany, dropCompany, must, type Company } from "@/test/db/harness";

import { DELETE, GET, PUT } from "./route";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

let a: Company;
let b: Company;
beforeAll(async () => {
  a = await createCompany("app-a");
  b = await createCompany("app-b");
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(async () => {
  session.client = a.members.owner.client;
  await must(
    admin.from("whatsapp_config").update({ meta_app_id: "1", meta_app_secret_encrypted: null })
      .in("account_id", [a.accountId, b.accountId]).select("id"),
  );
});

const put = (body: unknown) =>
  PUT(new Request("http://localhost/api/whatsapp/meta-app", { method: "PUT", body: JSON.stringify(body) }));
const appId = async (company: Company) =>
  (await must(admin.from("whatsapp_config").select("meta_app_id").eq("account_id", company.accountId).single())).meta_app_id;

test("el propietario guarda y quita su Meta App, y la otra empresa no cambia (AUTHZ-004)", async () => {
  const saved = await put({ meta_app_id: "2222", meta_app_secret: "synthetic" });
  expect([saved.status, await saved.json()]).toEqual([
    200, expect.objectContaining({ meta_app_id: "2222", has_app_secret: true }),
  ]);
  expect((await GET()).status).toBe(200);
  expect(await appId(b)).toBe("1");

  expect((await DELETE()).status).toBe(200);
  expect(await appId(a)).toBeNull();
  expect(await appId(b)).toBe("1");
});

test.each(["admin", "supervisor", "agent", "viewer"] as const)("%s no la lee ni la cambia (TEST-003)", async (role) => {
  session.client = a.members[role].client;
  expect([(await GET()).status, (await put({ meta_app_id: "3" })).status, (await DELETE()).status]).toEqual([403, 403, 403]);
  expect(await appId(a)).toBe("1");
});

test("sin sesión responde 401 (TEST-003)", async () => {
  session.client = anonClient();
  expect([(await GET()).status, (await put({ meta_app_id: "3" })).status, (await DELETE()).status]).toEqual([401, 401, 401]);
});
