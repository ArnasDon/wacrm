// Ver una campaña no exige el permiso de enviarlas (COV-013).
import { afterAll, beforeAll, expect, test, vi } from "vitest";

import { admin, createApiKey, createCompany, dropCompany, must, type Company } from "@/test/db/harness";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

import { GET } from "./[id]/route";
import { POST } from "./route";

let company: Company;
let id: string;
beforeAll(async () => {
  company = await createCompany("v1-broadcast");
  const row = await must(
    admin
      .from("broadcasts")
      .insert({ account_id: company.accountId, user_id: company.ownerId, name: "Julio", template_name: "promo" })
      .select("id")
      .single(),
  );
  id = row.id;
});
afterAll(() => dropCompany(company));

const headers = (key: string) => ({ authorization: `Bearer ${key}` });
const read = async (scopes: string[]) =>
  GET(new Request(`http://localhost/api/v1/broadcasts/${id}`, { headers: headers(await createApiKey(company, scopes)) }), {
    params: Promise.resolve({ id }),
  });

test("una clave de lectura consulta una campaña", async () => {
  const response = await read(["broadcasts:read"]);
  expect(response.status).toBe(200);
  expect((await response.json()).data).toMatchObject({ id, name: "Julio" });
});

test("las claves que envían campañas las siguen consultando", async () => {
  expect((await read(["broadcasts:send"])).status).toBe(200);
});

test("una clave sin permisos de campañas no la ve", async () => {
  expect((await read(["contacts:read", "messages:send"])).status).toBe(403);
});

test("una clave de lectura no envía campañas", async () => {
  const response = await POST(
    new Request("http://localhost/api/v1/broadcasts", {
      method: "POST",
      headers: headers(await createApiKey(company, ["broadcasts:read"])),
      body: JSON.stringify({ template_name: "promo", recipients: [{ to: "+51987000001" }] }),
    }),
  );
  expect(response.status).toBe(403);
});
