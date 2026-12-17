// Repetir la petición de una campaña no crea otra (API-005).
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { admin, createApiKey, createCompany, dropCompany, must, provider, type Company } from "@/test/db/harness";

const background = vi.hoisted(() => ({ tasks: [] as Array<() => Promise<unknown>> }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => Promise<unknown>) => void background.tasks.push(task),
}));

import { campaignPace } from "@/lib/whatsapp/broadcast-core";
import { POST } from "./route";

let a: Company;
let key: string;
beforeAll(async () => {
  a = await createCompany("bc-idem");
  key = await createApiKey(a, ["broadcasts:send"]);
  campaignPace.perSecond = 10_000;
});
afterAll(() => dropCompany(a));
beforeEach(() => {
  provider.reset();
  background.tasks = [];
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});

const recipients = [{ to: "+51987000001", params: ["Ana"] }, { to: "+51987000002" }, { to: "no es un número" }];
const post = async (id: string, body: object = { template_name: "promo", recipients }) => {
  const response = await POST(
    new Request("http://localhost/api/v1/broadcasts", {
      method: "POST", headers: { authorization: `Bearer ${key}`, "idempotency-key": id }, body: JSON.stringify(body),
    }),
  );
  return { status: response.status, body: await response.json() };
};
const campaigns = () => must(admin.from("broadcasts").select("id").eq("account_id", a.accountId));
const runBackground = async () => {
  while (background.tasks.length) await background.tasks.shift()!();
};

test("la misma clave devuelve la misma campaña y cada persona recibe un mensaje", async () => {
  const id = crypto.randomUUID();
  const answers = await Promise.all([post(id), post(id)]);
  await runBackground();
  answers.push(await post(id));
  await runBackground();
  expect(answers[0]).toMatchObject({ status: 202, body: { data: { accepted: 2, rejected: 1, status: "sending" } } });
  for (const answer of answers) expect(answer).toEqual(answers[0]);
  expect(await campaigns()).toHaveLength(1);
  expect(provider.calls).toHaveLength(2);
});

test("si no se llegó a crear, la misma clave sirve para volver a intentarlo", async () => {
  const before = (await campaigns()).length;
  const id = crypto.randomUUID();
  provider.dbFail = (url, init) => url.includes("/broadcast_recipients") && init?.method === "POST";
  expect((await post(id)).status).toBe(500);
  expect(await campaigns()).toHaveLength(before);
  provider.dbFail = undefined;
  expect((await post(id)).status).toBe(202);
  expect(await campaigns()).toHaveLength(before + 1);
});

test("si la campaña arrancó y se perdió la respuesta de la base, no se crea otra", async () => {
  const before = (await campaigns()).length;
  const id = crypto.randomUUID();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await realFetch(input, init);
    return String(input).includes("/rpc/start_broadcast")
      ? Response.json({ message: "simulated outage", code: "XX000" }, { status: 503 })
      : response;
  }) as typeof fetch;
  try {
    expect((await post(id)).status).toBe(202);
  } finally {
    globalThis.fetch = realFetch;
  }
  expect((await post(id)).status).toBe(202);
  expect(await campaigns()).toHaveLength(before + 1);
});
