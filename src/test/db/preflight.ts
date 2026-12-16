// Comprobación previa del proyecto `db`: solo se habla con una base local.
// Falla con una causa y un remedio, no con un error de conexión suelto.
import { Client } from "pg";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const HELP = "Guía: docs/testing/db.md";

export interface DbEnv {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  TEST_DB_URL?: string;
}

const REQUIRED: Array<keyof DbEnv> = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "TEST_DB_URL",
];

function hostOf(value: string): string | null {
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}

/** Variables presentes y apuntando a esta máquina. No toca la red. */
export function assertLocalEnv(env: DbEnv = process.env as DbEnv): void {
  const missing = REQUIRED.filter((key) => !env[key]);
  if (missing.length > 0) {
    throw new Error(
      `Las pruebas db necesitan una base local y faltan variables: ${missing.join(", ")}.\n` +
        `Arranca Supabase en local (pnpm supabase:start:test), vuelca sus claves en .env.local\n` +
        `y define TEST_DB_URL con la conexión directa a Postgres. ${HELP}`,
    );
  }
  for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "TEST_DB_URL"] as const) {
    const host = hostOf(env[key]!);
    if (!host || !LOOPBACK.has(host)) {
      throw new Error(
        `${key} apunta a "${host ?? "una dirección no válida"}". Las pruebas db solo aceptan ` +
          `127.0.0.1 o localhost: crean y borran usuarios y empresas. ${HELP}`,
      );
    }
  }
}

/** Variables correctas y servicios respondiendo con el esquema aplicado. */
export async function assertDbReachable(env: DbEnv = process.env as DbEnv): Promise<void> {
  assertLocalEnv(env);
  const unreachable = (what: string, cause: unknown) =>
    new Error(
      `No hay base local disponible: ${what} no responde (${cause instanceof Error ? cause.message : cause}).\n` +
        `¿Está arrancado Supabase? Prueba con pnpm supabase:start:test y revisa .env.local. ${HELP}`,
    );

  const api = env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/$/, "");
  try {
    const res = await fetch(`${api}/auth/v1/health`, {
      headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (cause) {
    throw unreachable("Auth", cause);
  }

  const db = new Client({ connectionString: env.TEST_DB_URL, connectionTimeoutMillis: 5_000 });
  try {
    await db.connect();
  } catch (cause) {
    throw unreachable("Postgres (TEST_DB_URL)", cause);
  }
  try {
    const { rows } = await db.query("select to_regclass('public.whatsapp_config') as t");
    if (!rows[0]?.t) {
      throw new Error(
        `La base no tiene el esquema de la aplicación. Aplica las migraciones ` +
          `(supabase db reset) y vuelve a intentarlo. ${HELP}`,
      );
    }
  } finally {
    await db.end().catch(() => {});
  }
}
