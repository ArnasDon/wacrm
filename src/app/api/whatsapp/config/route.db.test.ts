import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { admin, anonClient, createCompany, dropCompany, must, provider, type Company } from "@/test/db/harness";

import { DELETE, POST } from "./route";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

let fresh: Company;
let other: Company;
beforeAll(async () => {
  fresh = await createCompany("fresh");
  other = await createCompany("other");
});
afterAll(async () => {
  await dropCompany(fresh);
  await dropCompany(other);
});
beforeEach(async () => {
  provider.reset();
  session.client = fresh.members.owner.client;
  // Empresa que nunca se ha conectado: sin fila de configuración.
  await admin.from("whatsapp_config").delete().eq("account_id", fresh.accountId);
});

const credentials = { phone_number_id: "900100", waba_id: "800100", access_token: "synthetic", verify_token: "v", pin: "123456" };
const connect = async (body: Record<string, unknown> = credentials) => {
  const response = await POST(
    new Request("http://localhost/api/whatsapp/config", { method: "POST", body: JSON.stringify(body) }),
  );
  return { status: response.status, body: await response.json() };
};
const saved = () =>
  must(admin.from("whatsapp_config").select("phone_number_id, status, webhook_token").eq("account_id", fresh.accountId));
const metaError = (message: string, status = 400) => () => Response.json({ error: { message } }, { status });

describe("primera conexión de WhatsApp (UPS-002)", () => {
  test("una empresa nueva se conecta al primer intento y recibe su token de webhook", async () => {
    expect(await connect()).toMatchObject({ status: 200, body: { success: true, registered: true } });
    expect(await saved()).toEqual([
      { phone_number_id: "900100", status: "connected", webhook_token: expect.stringMatching(/^[0-9a-f]{32}$/) },
    ]);
  });

  test("puede volver a conectar después de restablecer, con un token distinto", async () => {
    await connect();
    const [first] = await saved();
    const reset = await DELETE(new Request("http://localhost/api/whatsapp/config", { method: "DELETE" }));
    expect(reset.status).toBe(200);
    expect(await saved()).toEqual([]);

    expect((await connect()).status).toBe(200);
    const [second] = await saved();
    expect(second.webhook_token).not.toBe(first.webhook_token);
  });

  test("cambiar el token de acceso conserva el del webhook", async () => {
    await connect();
    const [before] = await saved();
    expect((await connect({ ...credentials, access_token: "rotated" })).status).toBe(200);
    expect((await saved())[0].webhook_token).toBe(before.webhook_token);
  });
});

describe("cada fallo dice su causa (UX-005)", () => {
  test.each([
    ["token rechazado", metaError("Invalid OAuth access token - Cannot parse access token", 401), "meta_token"],
    ["número desconocido", metaError("Unsupported get request. Object with ID '900100' does not exist"), "meta_number"],
    ["Meta caída", () => new Response("", { status: 503 }), "meta_unreachable"],
    ["otro rechazo", metaError("(#4) Application request limit reached"), "meta_other"],
  ])("%s", async (_name, meta, code) => {
    provider.meta = meta;
    const { status, body } = await connect();
    expect([status, body.code]).toEqual([400, code]);
    expect(await saved()).toEqual([]);
  });

  test("número de otra empresa", async () => {
    const { status, body } = await connect({ ...credentials, phone_number_id: other.line });
    expect([status, body.code]).toEqual([409, "number_taken"]);
  });

  test("datos incompletos o PIN mal escrito", async () => {
    expect((await connect({ ...credentials, access_token: "" })).body.code).toBe("missing_fields");
    expect((await connect({ ...credentials, pin: "12" })).body.code).toBe("invalid_pin");
  });

  test("un fallo al guardar se reconoce como nuestro y lleva su código", async () => {
    provider.dbFail = (url, init) => url.includes("/whatsapp_config") && init?.method === "POST";
    const { status, body } = await connect();
    expect(status).toBe(500);
    expect(body).toMatchObject({ code: "server", detail: "XX000" });
  });
});

describe("solo el propietario conecta WhatsApp (AUTHZ-004, TEST-003)", () => {
  const reset = async () => (await DELETE(new Request("http://localhost/api/whatsapp/config", { method: "DELETE" }))).status;

  test.each(["admin", "supervisor", "agent", "viewer"] as const)("%s recibe 403 y nada cambia", async (role) => {
    await connect();
    const before = await saved();
    session.client = fresh.members[role].client;
    expect([(await connect({ ...credentials, access_token: "rotated" })).status, await reset()]).toEqual([403, 403]);
    expect(await saved()).toEqual(before);
  });

  test("sin sesión responde 401", async () => {
    session.client = anonClient();
    expect([(await connect()).status, await reset()]).toEqual([401, 401]);
  });

  test("restablecer no toca la conexión de otra empresa", async () => {
    await connect();
    expect(await reset()).toBe(200);
    expect(await must(admin.from("whatsapp_config").select("phone_number_id").eq("account_id", other.accountId)))
      .toEqual([{ phone_number_id: other.line }]);
  });
});
