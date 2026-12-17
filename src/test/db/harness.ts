// Base real para las pruebas `*.db.test.ts`.
//
// Dos empresas, los cinco roles, sesiones autenticadas de verdad y `fetch`
// simulado hacia Meta y los proveedores de IA. Cualquier otro destino falla:
// una prueba nunca sale de la máquina.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";

import { generateApiKey } from "@/lib/api-keys/keys";
import { encrypt } from "@/lib/whatsapp/encryption";

import { assertLocalEnv } from "./preflight";

// Antes de crear ningún cliente: sin base local, un mensaje claro.
assertLocalEnv();
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;

export type Role = "owner" | "admin" | "supervisor" | "agent" | "viewer";
export const ROLES: Role[] = ["owner", "admin", "supervisor", "agent", "viewer"];

const PASSWORD = "synthetic-Pass-1!";
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

/** Cliente de servicio: salta RLS. */
export const admin: SupabaseClient = createClient(
  SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  noSession,
);

/** Cliente sin sesión. */
export const anonClient = (): SupabaseClient =>
  createClient(SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, noSession);

export interface Member {
  userId: string;
  email: string;
  role: Role;
  /** Cliente con la sesión real de esta persona (RLS activa). */
  client: SupabaseClient;
}
export interface Company {
  accountId: string;
  ownerId: string;
  /** phone_number_id de la línea sintética. */
  line: string;
  members: Record<Role, Member>;
}

/** Falla en voz alta si Supabase devuelve error. */
export async function must<T>(
  query: PromiseLike<{ data: T; error: { message: string } | null }>,
): Promise<NonNullable<T>> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data as NonNullable<T>;
}

let seq = 0;
const unique = () => `${Date.now()}${process.pid}${++seq}`;

async function createUser(tag: string) {
  const email = `t-${tag}-${unique()}@local.test`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  if (error) throw error;
  const client = anonClient();
  const login = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (login.error) throw login.error;
  return { userId: data.user.id, email, client };
}

/** Empresa con los cinco roles y una línea de WhatsApp sintética. */
export async function createCompany(tag = "co"): Promise<Company> {
  const owner = await createUser(`${tag}-owner`);
  const profile = await must(
    admin.from("profiles").select("account_id").eq("user_id", owner.userId).single(),
  );
  const accountId = profile.account_id as string;
  const members = { owner: { ...owner, role: "owner" } } as Record<Role, Member>;
  for (const role of ROLES.slice(1)) {
    const user = await createUser(`${tag}-${role}`);
    const own = await must(
      admin.from("profiles").select("account_id").eq("user_id", user.userId).single(),
    );
    await must(
      admin
        .from("profiles")
        .update({ account_id: accountId, account_role: role })
        .eq("user_id", user.userId)
        .select(),
    );
    await must(admin.from("accounts").delete().eq("id", own.account_id).select());
    members[role] = { ...user, role };
  }
  const line = `999${unique()}`;
  await must(
    admin
      .from("whatsapp_config")
      .insert({
        account_id: accountId,
        user_id: owner.userId,
        phone_number_id: line,
        access_token: encrypt("synthetic"),
        status: "connected",
        webhook_token: `t-${line}`,
      })
      .select(),
  );
  return { accountId, ownerId: owner.userId, line, members };
}

export async function dropCompany(company?: Company): Promise<void> {
  if (!company) return;
  await admin.from("accounts").delete().eq("id", company.accountId);
  for (const member of Object.values(company.members)) {
    await admin.auth.admin.deleteUser(member.userId);
  }
}

/** Contacto con su conversación. */
export async function createChat(company: Company, phone = `519${unique().slice(-8)}`) {
  const base = { account_id: company.accountId, user_id: company.ownerId };
  const contact = await must(
    admin.from("contacts").insert({ ...base, phone, name: "Cliente sintético" }).select("id").single(),
  );
  const conversation = await must(
    admin.from("conversations").insert({ ...base, contact_id: contact.id }).select("id").single(),
  );
  return { contactId: contact.id as string, conversationId: conversation.id as string, phone };
}

/** Clave de la API pública de la empresa; devuelve el texto que se presenta en `Authorization`. */
export async function createApiKey(
  company: Company,
  scopes: string[] = ["messages:read", "contacts:read"],
  createdBy: string = company.ownerId,
) {
  const key = generateApiKey();
  await must(
    admin
      .from("api_keys")
      .insert({
        account_id: company.accountId,
        created_by: createdBy,
        name: "sintética",
        key_prefix: key.prefix,
        key_hash: key.hash,
        scopes,
      })
      .select("id"),
  );
  return key.plaintext;
}

/** `count` contactos de la empresa, insertados de una vez. */
export async function createContacts(company: Company, count: number, prefix = "Contacto") {
  const base = `518${unique().slice(-7)}`;
  const rows = Array.from({ length: count }, (_, i) => ({
    account_id: company.accountId,
    user_id: company.ownerId,
    phone: `${base}${String(i).padStart(5, "0")}`,
    name: `${prefix} ${i}`,
  }));
  for (let at = 0; at < rows.length; at += 500) {
    await must(admin.from("contacts").insert(rows.slice(at, at + 500)).select("id"));
  }
  return rows;
}

/**
 * Ejecuta SQL dentro de una transacción que siempre se revierte.
 * `as(userId)` cambia a `authenticated` con esa identidad; `as(null)` a `anon`.
 */
export async function inRollback<T>(
  run: (db: Client, as: (userId: string | null) => Promise<void>) => Promise<T>,
): Promise<T> {
  const db = new Client({ connectionString: process.env.TEST_DB_URL });
  await db.connect();
  try {
    await db.query("begin");
    return await run(db, async (userId) => {
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(userId ? { sub: userId, role: "authenticated" } : { role: "anon" }),
      ]);
      await db.query(`set local role ${userId ? "authenticated" : "anon"}`);
    });
  } finally {
    await db.query("rollback").catch(() => {});
    await db.end();
  }
}

// ---------------------------------------------------------------- fetch

export interface ProviderCall {
  url: string;
  method: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  signal: boolean;
}

/** Doble de Meta y de la IA. Cada prueba puede sustituir las respuestas. */
export const provider = {
  calls: [] as ProviderCall[],
  /** Respuesta de graph.facebook.com; `undefined` usa la correcta por defecto. */
  meta: undefined as ((call: ProviderCall) => Response | undefined | Promise<Response | undefined>) | undefined,
  /** Texto que devuelve la IA, o la respuesta entera para simular un rechazo. */
  ai: (async () => "Respuesta de la IA") as (body: unknown) => Promise<string | Response>,
  /** Devuelve true para simular una caída de la base en esa petición. */
  dbFail: undefined as ((url: string, init?: RequestInit) => boolean) | undefined,
  reset() {
    this.calls = [];
    this.meta = undefined;
    this.ai = async () => "Respuesta de la IA";
    this.dbFail = undefined;
  },
  /** Cuerpos enviados por WhatsApp a un teléfono. */
  sentTo(phone: string) {
    return this.calls.filter((call) => call.body?.to === phone).map((call) => call.body);
  },
};

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  if (url.startsWith(SUPABASE_URL)) {
    if (provider.dbFail?.(url, init)) {
      return Response.json({ message: "simulated outage", code: "XX000" }, { status: 503 });
    }
    return realFetch(input, init);
  }
  let body: unknown = null;
  if (typeof init?.body === "string") {
    try {
      body = JSON.parse(init.body);
    } catch {
      body = init.body;
    }
  }
  const call: ProviderCall = { url, method: init?.method ?? "GET", body, signal: !!init?.signal };
  const target = new URL(url).hostname;
  if (target === "graph.facebook.com") {
    provider.calls.push(call);
    return (
      (await provider.meta?.(call)) ??
      Response.json({ success: true, messages: [{ id: `wamid.T${unique()}` }] })
    );
  }
  if (target === "api.openai.com" && url.includes("/chat/completions")) {
    provider.calls.push(call);
    const reply = await provider.ai(body);
    if (reply instanceof Response) return reply;
    return Response.json({
      choices: [{ message: { content: reply } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
  }
  throw new Error(`Salida bloqueada en pruebas: ${target}`);
}) as typeof fetch;

// --------------------------------------------------------------- webhook

type Payload = Record<string, unknown>;
const change = (company: Company, value: Payload) => ({
  entry: [
    {
      id: "waba",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: { phone_number_id: company.line, display_phone_number: "1" },
            ...value,
          },
        },
      ],
    },
  ],
});

export const nowSeconds = () => Math.floor(Date.now() / 1000);

export const textMessage = (from: string, body: string, id = `wamid.I${unique()}`, at = nowSeconds()) => ({
  id,
  from,
  timestamp: String(at),
  type: "text",
  text: { body },
});

export const inboundPayload = (company: Company, ...messages: Array<Payload & { from?: string }>) =>
  change(company, {
    contacts: messages.map((m) => ({ wa_id: m.from, profile: { name: "Cliente sintético" } })),
    messages,
  });

export const statusPayload = (company: Company, ...statuses: Payload[]) => change(company, { statuses });
