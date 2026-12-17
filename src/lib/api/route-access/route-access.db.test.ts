// Cada verbo de `src/app/api`, llamado de verdad: sin credencial, con un rol o
// permiso insuficiente, con un recurso de otra empresa, con uno propio y con
// datos que no se entienden (TEST-003). Qué espera cada uno está en `cases.ts`.
import { createHmac } from "node:crypto";
import { readdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";

import { API_SCOPES, hasScope } from "@/lib/api-keys/scopes";
import { hasMinRole } from "@/lib/auth/roles";
import {
  admin,
  anonClient,
  createApiKey,
  createCompany,
  dropCompany,
  must,
  provider,
  ROLES,
  type Company,
  type Role,
} from "@/test/db/harness";

import { KNOWN_ISSUES, ROUTES, type BuildCall, type Call, type RouteCase } from "./cases";
import { companySnapshot, fillCompany, resourcesOf, type Resources } from "./resources";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));
vi.stubEnv("WHATSAPP_TEMPLATES_DRY_RUN", "true");
vi.stubEnv("VAPID_PUBLIC_KEY", "x");
vi.stubEnv("VAPID_PRIVATE_KEY", "x");
vi.stubEnv("VAPID_SUBJECT", "mailto:x@local.test");

// --------------------------------------------------------------- rutas

const API = join(process.cwd(), "src", "app", "api");
const VERBS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

const handlers = new Map<string, Handler>();
for (const entry of readdirSync(API, { recursive: true, withFileTypes: true })) {
  if (!/^route\.tsx?$/.test(entry.name)) continue;
  const file = join(entry.parentPath, entry.name);
  const path = relative(API, dirname(file)).split(sep).join("/");
  const exported = (await import(/* @vite-ignore */ file)) as Record<string, Handler>;
  for (const verb of VERBS) if (exported[verb]) handlers.set(`${path}#${verb}`, exported[verb]);
}

const howToDeclare = (key: string) => `
«${key}» es una ruta nueva y falta decir quién puede llamarla.
Añade una línea a ROUTES, en src/lib/api/route-access/cases.ts:

  "${key}": { access: { role: "…" }${key.includes("[") ? ", call: byId((r) => r.…())" : ""} },

  access  { role } el rol más bajo que entra · { scope } clave de la API pública ·
          "cron" · "signature" · { open: "por qué es pública", stranger: estado }
  call    parámetros, query o cuerpo válidos. Pide a \`other\` todo recurso que la
          ruta reciba por id: la prueba pasará uno de otra empresa.
  foreign respuesta a un recurso ajeno, si no es 404.

Si el recurso es nuevo, créalo en resources.ts.`;

test("encuentra las rutas", () => expect(handlers.size).toBeGreaterThan(100));

// ----------------------------------------------------------- empresas

let a: Company;
let b: Company;
let own: Resources;
let other: Resources;
let db: Client;

beforeAll(async () => {
  a = await createCompany("route-a");
  b = await createCompany("route-b");
  own = resourcesOf(a);
  other = resourcesOf(b);
  await fillCompany(own);
  await fillCompany(other);
  db = new Client({ connectionString: process.env.TEST_DB_URL });
  await db.connect();
});
afterAll(async () => {
  await db?.end();
  await dropCompany(a);
  await dropCompany(b);
  // Los que crean las rutas de alta.
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
  for (const user of data.users) {
    if (user.email?.startsWith("t-route-")) await admin.auth.admin.deleteUser(user.id);
  }
});
beforeEach(() => {
  provider.reset();
  session.client = anonClient();
  // Cada ruta registra lo que rechaza; aquí es lo esperado.
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});

// ----------------------------------------------------------- llamadas

type Credential =
  | { as: Role; company?: Company }
  | { scopes: string[] }
  | { headers: Record<string, string> }
  | null;

const UUID = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;
/** Cuerpo de una petición con JSON a medias. */
const BROKEN = Symbol("JSON roto");

async function send(key: string, call: Call, credential: Credential) {
  const [path, method] = key.split("#");
  const body = call.body === BROKEN ? "{" : call.body === undefined ? undefined : JSON.stringify(call.body);
  const headers: Record<string, string> = {};
  if (credential && "as" in credential) session.client = (credential.company ?? a).members[credential.as].client;
  if (credential && "scopes" in credential) headers.authorization = `Bearer ${await createApiKey(a, credential.scopes)}`;
  if (credential && "headers" in credential) Object.assign(headers, credential.headers);
  if (ROUTES[key].access === "signature" && credential) {
    const secret = process.env.META_APP_SECRET!;
    headers["x-hub-signature-256"] = `sha256=${createHmac("sha256", secret).update(body ?? "").digest("hex")}`;
  }
  const url = path.replace(/\[(\w+)\]/g, (_, name) => encodeURIComponent(call.params?.[name] ?? "falta"));
  const response = await handlers.get(key)!(
    new Request(`http://localhost/api/${url}${call.query ?? ""}`, { method, headers, body }),
    { params: Promise.resolve(call.params ?? {}) },
  );
  return { status: response.status, text: await response.text() };
}

/** La credencial más baja que entra. */
function lowest({ access, as }: RouteCase): Credential {
  if (access === "cron") return { headers: { "x-cron-secret": process.env.AUTOMATION_CRON_SECRET! } };
  if (access === "signature") return { headers: {} };
  if ("role" in access) return { as: as ?? access.role };
  if ("scope" in access) return { scopes: access.scope ? [access.scope] : [] };
  return null;
}
/** La más alta: quien más puede tampoco alcanza otra empresa. */
function highest(route: RouteCase): Credential {
  if (typeof route.access === "object" && "role" in route.access) return { as: "owner" };
  if (typeof route.access === "object" && "scope" in route.access) return { scopes: [...API_SCOPES] };
  return lowest(route);
}

/** La misma persona, en otra empresa. */
const from = (company: Company, credential: Credential): Credential =>
  credential && "as" in credential ? { ...credential, company } : credential;

/** Construye la petición y avisa si el recurso no se pidió a `other`. */
async function build(call: BuildCall | undefined, mine: Resources, to: Resources) {
  let used = false;
  const watched = new Proxy(to, {
    get(target, name) {
      used = true;
      return Reflect.get(target, name);
    },
  });
  // `push` distingue lo propio de lo ajeno por identidad.
  const request = (await call?.(mine, mine === to ? mine : watched)) ?? {};
  return { request, used };
}

const both = async () => [await companySnapshot(db, a.accountId), await companySnapshot(db, b.accountId)];

/** Un caso conocido debe seguir fallando; al arreglarlo, pide borrar su línea. */
function check(key: string, name: string, run: () => Promise<void>) {
  const id = `${key} · ${name}`;
  test(KNOWN_ISSUES[id] ? `${name} (conocido: ${KNOWN_ISSUES[id]})` : name, async () => {
    if (!KNOWN_ISSUES[id]) return run();
    const failed = await run().then(
      () => false,
      () => true,
    );
    expect(failed, `«${id}» ya se cumple: borra su línea de KNOWN_ISSUES en cases.ts`).toBe(true);
  });
}

// -------------------------------------------------------------- casos

for (const [key, route] of Object.entries(ROUTES)) {
  const [path, verb] = key.split("#");
  const { access } = route;

  // Una ruta declarada que esta rama no tiene no es un fallo.
  describe.skipIf(!handlers.has(key))(`${verb} /api/${path}`, () => {
    if (typeof access === "object" && "open" in access) {
      check(key, "sin credencial: lo que se decidió enseñar", async () => {
        expect(access.open.length, "falta la razón").toBeGreaterThan(15);
        const { request } = await build(route.call, own, own);
        const before = await both();
        const result = await send(key, request, null);
        expect(result.status).toBe(access.stranger);
        expect(result.text).not.toContain(own.mark);
        expect(await both()).toEqual(before);
      });
    } else {
      check(key, "sin credencial: 401", async () => {
        const { request } = await build(route.call, own, own);
        const before = await both();
        const wrong: Credential[] = [null];
        if (access === "cron") wrong.push({ headers: { "x-cron-secret": "otro" } });
        if (typeof access === "object" && "scope" in access) {
          wrong.push({ headers: { authorization: "Bearer wacrm_live_desconocida" } });
        }
        for (const credential of wrong) {
          const result = await send(key, request, credential);
          expect(result.status).toBe(401);
          expect(result.text).not.toContain(own.mark);
        }
        expect(await both()).toEqual(before);
        expect(provider.calls).toEqual([]);
      });
    }

    if (access === "signature") {
      check(key, "con una firma que no corresponde: 401", async () => {
        const { request } = await build(route.call, own, own);
        for (const signature of ["sha256=00", `sha256=${"0".repeat(64)}`]) {
          const [path] = key.split("#");
          const response = await handlers.get(key)!(
            new Request(`http://localhost/api/${path}`, {
              method: verb,
              headers: { "x-hub-signature-256": signature },
              body: JSON.stringify(request.body),
            }),
            { params: Promise.resolve(request.params ?? {}) },
          );
          expect(response.status).toBe(401);
        }
      });
    }

    if (typeof access === "object" && "role" in access) {
      const lower = ROLES.filter((role) => !hasMinRole(role, access.role));
      if (lower.length > 0) {
        check(key, `rol insuficiente (${lower.join(", ")}): 403`, async () => {
          const { request } = await build(route.call, own, own);
          const before = await both();
          for (const role of lower) {
            const result = await send(key, request, { as: role });
            expect(result.status, role).toBe(403);
            expect(result.text).not.toContain(own.mark);
          }
          expect(await both()).toEqual(before);
          expect(provider.calls).toEqual([]);
        });
      }
      const { permission, role } = access;
      if (permission) {
        check(key, `${role} sin ${permission}: 403`, async () => {
          const rule = { account_id: a.accountId, role, permission };
          const { request } = await build(route.call, own, own);
          await must(admin.from("workspace_role_permissions").insert({ ...rule, allowed: false }).select("role"));
          try {
            const result = await send(key, request, { as: role });
            expect(result.status).toBe(403);
            expect(result.text).not.toContain(own.mark);
          } finally {
            await admin.from("workspace_role_permissions").delete().match(rule);
          }
        });
      }
    }

    if (typeof access === "object" && "scope" in access && access.scope) {
      const { scope } = access;
      check(key, `clave sin ${scope}: 403`, async () => {
        const { request } = await build(route.call, own, own);
        const before = await companySnapshot(db, b.accountId);
        const rest = API_SCOPES.filter((candidate) => !hasScope([candidate], scope));
        for (const scopes of [[], rest]) {
          const result = await send(key, request, { scopes });
          expect(result.status).toBe(403);
          expect(result.text).not.toContain(own.mark);
        }
        expect(await companySnapshot(db, b.accountId)).toEqual(before);
        expect(provider.calls).toEqual([]);
      });
    }

    const hasTenant = typeof access === "object" && !("open" in access);
    if (hasTenant) {
      const reach = async (call: BuildCall | undefined, status: number | undefined) => {
        const company = route.disposable ? await createCompany("route-c") : a;
        onTestFinished(() => (route.disposable ? dropCompany(company) : undefined));
        const { request, used } = await build(call, route.disposable ? resourcesOf(company) : own, other);
        if (path.includes("[")) {
          expect(used, `«${key}» recibe un id: en \`call\`, pídelo a \`other\``).toBe(true);
        }
        provider.meta = route.meta;
        const before = await companySnapshot(db, b.accountId);
        const result = await send(key, request, from(company, highest(route)));
        if (used) expect(result.status).toBe(status ?? 404);
        else expect(result.status).toBeLessThan(500);
        expect(result.text).not.toContain(other.mark);
        expect(await companySnapshot(db, b.accountId)).toEqual(before);
        expect(JSON.stringify(provider.calls)).not.toContain(b.line);
      };
      check(key, "otra empresa: ni se lee ni se toca", () => reach(route.call, route.foreign));
      for (const [name, extra] of Object.entries(route.alsoForeign ?? {})) {
        check(key, `otra empresa, ${name}`, () => reach(extra.call, extra.status));
      }
    }

    if (typeof access !== "object" || !("open" in access)) {
      check(key, "lo propio: entra", async () => {
        const company = route.disposable ? await createCompany("route-c") : a;
        onTestFinished(() => (route.disposable ? dropCompany(company) : undefined));
        const mine = route.disposable ? resourcesOf(company) : own;
        const { request } = await build(route.call, mine, mine);
        provider.meta = route.meta;
        const result = await send(key, request, from(company, lowest(route)));
        if (route.own) expect(result.status, result.text).toBe(route.own);
        else expect(Math.floor(result.status / 100), result.text).toBe(2);
      });
    }

    const survives = async (change: (request: Call) => Call) => {
      const { request } = await build(route.call, own, own);
      const result = await send(key, change(request), lowest(route));
      expect(result.status, result.text).toBeLessThan(500);
    };
    if (/\bother\b/.test(String(route.call))) {
      check(key, "un id mal formado: nunca 500", () =>
        survives((request) => JSON.parse(JSON.stringify(request).replace(UUID, "no-es-un-id")) as Call),
      );
    }
    if (route.call && ["POST", "PUT", "PATCH"].includes(verb)) {
      check(key, "un JSON roto: nunca 500", () => survives((request) => ({ ...request, body: BROKEN })));
    }
  });
}

const undeclared = [...handlers.keys()].filter((key) => !ROUTES[key]);
test.each(undeclared)("%s está declarada", (key) => {
  expect.fail(howToDeclare(key));
});
