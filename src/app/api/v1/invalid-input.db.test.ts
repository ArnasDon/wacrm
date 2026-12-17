// Una entrada que la API no entiende es un error de quien llama: 4xx con su
// código, nunca un 500 ni una lista que parece correcta (API-008).
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import { createApiKey, createChat, createCompany, dropCompany, type Company } from "@/test/db/harness";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

import * as broadcast from "./broadcasts/[id]/route";
import * as broadcasts from "./broadcasts/route";
import * as contact from "./contacts/[id]/route";
import * as contacts from "./contacts/route";
import * as messages from "./conversations/[id]/messages/route";
import * as conversation from "./conversations/[id]/route";
import * as conversations from "./conversations/route";
import * as send from "./messages/route";
import * as webhook from "./webhooks/[id]/route";
import * as webhooks from "./webhooks/route";

let company: Company;
let key: string;
let chat: Awaited<ReturnType<typeof createChat>>;

beforeAll(async () => {
  company = await createCompany("v1-invalid");
  chat = await createChat(company);
  key = await createApiKey(company, [
    "messages:send",
    "messages:read",
    "contacts:read",
    "contacts:write",
    "conversations:read",
    "broadcasts:send",
    "webhooks:manage",
  ]);
});
afterAll(() => dropCompany(company));

type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;

async function call(handler: unknown, { query = "", id = "", method = "GET", body }: {
  query?: string;
  id?: string;
  method?: string;
  body?: unknown;
}) {
  const response = await (handler as Handler)(
    new Request(`http://localhost/api/v1${query}`, {
      method,
      headers: { authorization: `Bearer ${key}` },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
  return { status: response.status, body: await response.json() };
}

const cursor = (text: string) => Buffer.from(text).toString("base64url");
const ID = "11111111-1111-4111-8111-111111111111";
const badCursors = {
  "que no es base64": "@@@",
  "sin separador": cursor("nada"),
  "con un id que no es uuid": cursor("2026-01-01T00:00:00Z|abc"),
  "con una fecha ilegible": cursor(`ayer|${ID}`),
  "con una fecha fuera del formato": cursor(`2026-01-01 (x)|${ID}`),
  "con un día que no existe": cursor(`2026-02-30T00:00:00Z|${ID}`),
  "con un año que no existe": cursor(`0000-01-01T00:00:00Z|${ID}`),
};

describe("filtros de los listados", () => {
  const lists: Array<[string, unknown]> = [
    ["contacts", contacts.GET],
    ["conversations", conversations.GET],
    ["conversations/{id}/messages", messages.GET],
  ];
  for (const [name, handler] of lists) {
    test.each(Object.entries(badCursors))(`${name}: un cursor %s`, async (_label, value) => {
      const result = await call(handler, { query: `?cursor=${encodeURIComponent(value)}`, id: chat.conversationId });
      expect(result).toMatchObject({ status: 400, body: { error: { code: "bad_request" } } });
    });
  }

  test.each([
    ["conversations?contact_id=abc", conversations.GET],
    ["conversations?status=foo", conversations.GET],
    ["contacts?tag=abc", contacts.GET],
    ["contacts?search=%28%29", contacts.GET],
  ])("%s", async (path, handler) => {
    const query = path.slice(path.indexOf("?"));
    expect(await call(handler, { query })).toMatchObject({ status: 400, body: { error: { code: "bad_request" } } });
  });

  test("los filtros válidos, los vacíos y el tamaño de página siguen igual", async () => {
    for (const query of ["", "?status=&contact_id=&cursor=", "?status=open", `?contact_id=${chat.contactId}`, "?limit=abc"]) {
      const result = await call(conversations.GET, { query });
      expect(result.status).toBe(200);
      expect(result.body.data).toHaveLength(1);
    }
    for (const query of ["?search=", `?search=${chat.phone}`, "?search=sint%C3%A9tico"]) {
      expect((await call(contacts.GET, { query })).body.data).toHaveLength(1);
    }
    expect((await call(contacts.GET, { query: `?tag=${ID}` })).body.data).toEqual([]);
  });
});

test.each([
  ["GET contacts", contact.GET, "GET", undefined],
  ["PATCH contacts", contact.PATCH, "PATCH", { name: "x" }],
  ["GET conversations", conversation.GET, "GET", undefined],
  ["GET messages", messages.GET, "GET", undefined],
  ["GET broadcasts", broadcast.GET, "GET", undefined],
  ["GET webhooks", webhook.GET, "GET", undefined],
  ["PATCH webhooks", webhook.PATCH, "PATCH", { is_active: true }],
  ["DELETE webhooks", webhook.DELETE, "DELETE", undefined],
])("%s/{id}: un id mal formado no existe", async (_name, handler, method, body) => {
  expect(await call(handler, { id: "abc", method, body })).toMatchObject({
    status: 404,
    body: { error: { code: "not_found" } },
  });
});

describe("cuerpos que no se entienden", () => {
  const nul = "a\u0000b";
  const routes: Array<[string, unknown, string, Record<string, unknown>]> = [
    ["POST messages", send.POST, "POST", { to: "+51987000001", text: "hola", name: nul }],
    ["POST contacts", contacts.POST, "POST", { phone: "+51987000002", name: nul }],
    ["PATCH contacts", contact.PATCH, "PATCH", { name: nul }],
    ["POST broadcasts", broadcasts.POST, "POST", { name: nul, template_name: "t", recipients: [{ to: "+51987000003" }] }],
    ["POST webhooks", webhooks.POST, "POST", { url: 5, events: ["message.received"] }],
    ["PATCH webhooks", webhook.PATCH, "PATCH", { events: "message.received" }],
  ];
  for (const [name, handler, method, odd] of routes) {
    test.each([
      ["JSON roto", "{"],
      ["una lista", []],
      ["un texto", '"hola"'],
      ["null", "null"],
      ["un valor que no se puede guardar", odd],
    ])(`${name}: %s`, async (_label, body) => {
      expect(await call(handler, { id: chat.contactId, method, body })).toMatchObject({
        status: 400,
        body: { error: { code: "bad_request" } },
      });
    });
  }

  test.each([
    ["destinatarios que no son objetos", broadcasts.POST, { template_name: "t", recipients: [null, 3, "x", { to: {} }] }],
    ["un tipo de mensaje desconocido", send.POST, { to: "+51987000004", type: "fax", text: "x" }],
    ["una respuesta a un id mal formado", send.POST, { to: "+51987000005", text: "x", reply_to_message_id: "abc" }],
    ["un interactivo incompleto", send.POST, { to: "+51987000006", type: "interactive", interactive_payload: { kind: "list" } }],
    ["etiquetas con un valor que no se puede guardar", contacts.POST, { phone: "+51987000007", tags: [nul] }],
  ])("%s", async (_label, handler, body) => {
    expect((await call(handler, { method: "POST", body })).status).toBe(400);
  });
});
