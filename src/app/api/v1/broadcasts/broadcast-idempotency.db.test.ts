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

// Una petición lenta: crear los contactos tarda más que el plazo de abandono.
const requestRow = (id: string) =>
  must(admin.from("send_requests").select("id, status, created_at").eq("account_id", a.accountId).eq("idempotency_key", id).maybeSingle());
const longAgo = new Date(Date.now() - 600_000).toISOString();
const age = (id: string) =>
  must(admin.from("send_requests").update({ created_at: longAgo }).eq("idempotency_key", id).select("id"));
const gate = () => {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
};
/** Retiene la primera petición que coincida hasta que se abra. */
function hold(matches: (url: string, init?: RequestInit) => boolean) {
  const realFetch = globalThis.fetch;
  const { open, opened } = gate();
  const reached = gate();
  let used = false;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!used && matches(String(input), init)) {
      used = true;
      reached.open();
      await opened;
    }
    return realFetch(input, init);
  }) as typeof fetch;
  return { release: open, reached: reached.opened, restore: () => void (globalThis.fetch = realFetch) };
}
const creatingContact = (url: string, init?: RequestInit) => url.includes("/contacts") && init?.method === "POST";
const fresh = () => ({
  template_name: "promo", recipients: [{ to: `+5198${String(Math.random()).slice(2, 9)}` }],
});

test("una petición lenta dada por abandonada no crea otra campaña ni libera la clave ajena", async () => {
  const before = (await campaigns()).length;
  const id = crypto.randomUUID();
  const body = fresh();
  const slow = hold(creatingContact);
  try {
    const first = post(id, body);
    await slow.reached;
    await age(id);
    const second = await post(id, body);
    expect(second.status).toBe(202);
    slow.release();
    // Llega tarde: ni crea otra ni deja la clave libre para una tercera.
    expect((await first).status).toBe(409);
    expect(await post(id, body)).toEqual(second);
  } finally {
    slow.restore();
  }
  expect(await campaigns()).toHaveLength(before + 1);
  await runBackground();
  expect(provider.sentTo(body.recipients[0].to.slice(1))).toHaveLength(1);
});

test("mientras crea los contactos da señales de vida", async () => {
  const id = crypto.randomUUID();
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const slow = hold(creatingContact);
  try {
    const running = post(id, fresh());
    await slow.reached;
    const started = (await requestRow(id))!.created_at;
    vi.advanceTimersByTime(60_000);
    await vi.waitFor(async () => expect((await requestRow(id))!.created_at).not.toBe(started), { timeout: 5_000 });
    slow.release();
    expect((await running).status).toBe(202);
  } finally {
    vi.useRealTimers();
    slow.restore();
  }
});

test.each([
  ["antes de crear la campaña", false],
  ["con la campaña ya en marcha", true],
])("si el proceso muere %s, repetir deja una sola", async (_when, launched) => {
  const before = (await campaigns()).length;
  const id = crypto.randomUUID();
  const body = fresh();
  if (launched) await post(id, body);
  else {
    const dead = hold(creatingContact);
    void post(id, body);
    await dead.reached;
    dead.restore();
  }
  // Nadie llegó a anotar el final.
  await must(
    admin.from("send_requests").update({ status: "sending", response: null, response_status: null, created_at: longAgo })
      .eq("idempotency_key", id).select("id"),
  );
  const answers = await Promise.all([post(id, body), post(id, body), post(id, body)]);
  for (const { status } of answers) expect([202, 409]).toContain(status);
  expect(answers.some(({ status }) => status === 202)).toBe(true);
  expect((await post(id, body)).status).toBe(202);
  expect(await campaigns()).toHaveLength(before + 1);
});

test("una lista a medias de un proceso muerto se rehace entera", async () => {
  const before = (await campaigns()).length;
  const id = crypto.randomUUID();
  const body = fresh();
  const dead = hold((url) => url.includes("/rpc/start_broadcast"));
  void post(id, body);
  await dead.reached;
  dead.restore();
  await age(id);
  expect((await post(id, body)).status).toBe(202);
  expect(await campaigns()).toHaveLength(before + 1);
  await runBackground();
  expect(provider.sentTo(body.recipients[0].to.slice(1))).toHaveLength(1);
});
