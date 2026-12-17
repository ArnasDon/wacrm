// Guardar un flujo activo lo publica: pasa la misma validación que activarlo y
// se sustituye entero o no se toca.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { admin, createCompany, dropCompany, must, provider, type Company } from "@/test/db/harness";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

import { GET, PUT } from "../route";
import { POST as activate } from "./route";

let company: Company;
beforeAll(async () => {
  company = await createCompany("save");
  session.client = company.members.owner.client;
});
afterAll(() => dropCompany(company));
beforeEach(() => provider.reset());

const good = [
  { node_key: "a", node_type: "send_message", config: { text: "Hola", next_node_key: "fin" }, position_x: 10.6 },
  { node_key: "fin", node_type: "end", config: {} },
];
const loop = [
  { node_key: "a", node_type: "send_message", config: { text: "A", next_node_key: "b" } },
  { node_key: "b", node_type: "send_message", config: { text: "B", next_node_key: "a" } },
];

async function createFlow(status: string, nodes = good) {
  const { id } = await must(
    admin.from("flows").insert({
      account_id: company.accountId, user_id: company.ownerId, name: "Bienvenida", status,
      trigger_type: "manual", trigger_config: {}, entry_node_id: "a",
    }).select("id").single(),
  );
  await must(
    admin.from("flow_nodes").insert(
      nodes.map(({ node_key, node_type, config }) => ({ flow_id: id, node_key, node_type, config })),
    ).select("id"),
  );
  return id as string;
}
const at = (id: string) => ({ params: Promise.resolve({ id }) });
const request = (method: string, body?: unknown) =>
  new Request("http://localhost/api/flows/x", { method, body: body ? JSON.stringify(body) : undefined });
const put = (id: string, body: unknown) => PUT(request("PUT", body), at(id));
const keys = async (id: string) =>
  (await must(admin.from("flow_nodes").select("node_key, config").eq("flow_id", id).order("created_at")));

test("un grafo inválido no reemplaza al activo", async () => {
  const id = await createFlow("active");
  const before = await keys(id);
  const broken = [{ node_key: "a", node_type: "send_message", config: { text: "", next_node_key: "" } }];
  const response = await put(id, { name: "Otro", nodes: broken });
  expect(response.status).toBe(422);
  expect((await response.json()).issues.map((i: { code: string }) => i.code)).toEqual(["needsText", "needsNext"]);
  expect(await keys(id)).toEqual(before);
  expect(await must(admin.from("flows").select("name, status").eq("id", id).single())).toEqual({
    name: "Bienvenida", status: "active",
  });
});

test("el mismo grafo sí se guarda como borrador, pero no se activa", async () => {
  const id = await createFlow("draft");
  expect((await put(id, { nodes: loop })).status).toBe(200);
  const response = await activate(request("POST", { status: "active" }), at(id));
  expect(response.status).toBe(422);
  expect((await response.json()).issues).toMatchObject([{ code: "cycle", params: { nodes: "a → b" } }]);
});

test("cambiar solo el disparador de un flujo activo también se valida", async () => {
  const id = await createFlow("active");
  expect((await put(id, { trigger_type: "keyword", trigger_config: { keywords: [] } })).status).toBe(422);
  expect((await put(id, { trigger_type: "keyword", trigger_config: { keywords: ["hola"] } })).status).toBe(200);
  expect(await keys(id)).toHaveLength(2);
});

test("si un nodo no se puede guardar, se conserva todo lo anterior", async () => {
  const id = await createFlow("draft");
  const before = await keys(id);
  const twice = [good[0], good[0]];
  expect((await put(id, { name: "Otro", nodes: twice })).status).toBe(500);
  expect(await keys(id)).toEqual(before);
  expect(await must(admin.from("flows").select("name").eq("id", id).single())).toEqual({ name: "Bienvenida" });
});

test("un flujo activado mientras se guardaba no recibe una versión sin validar", async () => {
  const id = await createFlow("draft");
  const { data } = await admin.rpc("save_flow", {
    p_flow: id, p_account: company.accountId, p_expected_status: "active", p_patch: {}, p_nodes: loop,
  });
  expect(data).toBe("changed");
  expect(await keys(id)).toHaveLength(2);
});

test("guardar conserva el orden de los nodos y activar funciona después", async () => {
  const id = await createFlow("draft");
  const nodes = ["a", "z", "m", "b"].map((key, i, all) => ({
    node_key: key, node_type: "send_message", config: { text: key, next_node_key: all[i + 1] ?? "fin" },
  }));
  expect((await put(id, { nodes: [...nodes, good[1]] })).status).toBe(200);
  const loaded = await (await GET(request("GET"), at(id))).json();
  expect(loaded.nodes.map((n: { node_key: string }) => n.node_key)).toEqual(["a", "z", "m", "b", "fin"]);
  expect((await activate(request("POST", { status: "active" }), at(id))).status).toBe(200);
});

test("si los nodos no se pueden leer, el editor recibe un error y no un flujo vacío", async () => {
  const id = await createFlow("draft");
  provider.dbFail = (url) => url.includes("/flow_nodes");
  expect((await GET(request("GET"), at(id))).status).toBe(500);
});
