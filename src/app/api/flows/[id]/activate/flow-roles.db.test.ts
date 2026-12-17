// Quién cambia un flujo: la API y la base responden lo mismo a cada rol.
import { afterAll, beforeAll, expect, test, vi } from "vitest";

import { admin, createCompany, dropCompany, must, ROLES, type Company } from "@/test/db/harness";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

import { POST } from "./route";

let company: Company;
let flowId: string;
beforeAll(async () => {
  company = await createCompany("flows");
  const flow = await must(
    admin
      .from("flows")
      .insert({ account_id: company.accountId, user_id: company.ownerId, name: "Bienvenida", trigger_type: "manual", trigger_config: {} })
      .select("id")
      .single(),
  );
  flowId = flow.id;
  await must(
    admin.from("flow_nodes").insert({ flow_id: flowId, node_key: "inicio", node_type: "end", config: {} }).select("id"),
  );
});
afterAll(() => dropCompany(company));

const setStatus = (status: string) =>
  POST(
    new Request("http://localhost/api/flows/x/activate", { method: "POST", body: JSON.stringify({ status }) }),
    { params: Promise.resolve({ id: flowId }) },
  );

test.each(ROLES)("cambiar el estado por la API como %s", async (role) => {
  session.client = company.members[role].client;
  const response = await setStatus("archived");
  expect(response.status).toBe(["owner", "admin"].includes(role) ? 200 : 403);
});

test("activar por la API exige un flujo válido", async () => {
  session.client = company.members.owner.client;
  expect((await setStatus("active")).status).toBe(422);
});

test.each(ROLES)("escribir sin pasar por la API como %s", async (role) => {
  const { client } = company.members[role];
  const before = await must(admin.from("flows").select("*").eq("id", flowId).single());
  const attempts = await Promise.all([
    client.from("flows").update({ status: "active" }).eq("id", flowId).select("id"),
    client.from("flows").insert({ account_id: company.accountId, user_id: company.members[role].userId, name: "Otro" }).select("id"),
    client.from("flow_nodes").update({ node_type: "start" }).eq("flow_id", flowId).select("id"),
    client.from("flows").delete().eq("id", flowId).select("id"),
  ]);
  expect(attempts.map((a) => a.error?.code)).toEqual(["42501", "42501", "42501", "42501"]);
  expect(await must(admin.from("flows").select("*").eq("id", flowId).single())).toEqual(before);
});

test.each(ROLES)("ver los flujos como %s", async (role) => {
  const { client } = company.members[role];
  expect(await must(client.from("flows").select("id"))).toEqual([{ id: flowId }]);
  expect(await must(client.from("flow_nodes").select("node_key"))).toEqual([{ node_key: "inicio" }]);
});
