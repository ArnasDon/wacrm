# Pruebas contra Postgres real (proyecto `db`)

Las pruebas `*.db.test.ts` corren contra un Supabase local: Auth, PostgREST y Postgres
reales, con todas las migraciones aplicadas. Existen para lo que un doble en memoria no
puede comprobar: filtros, políticas RLS, límites de filas, restricciones y disparadores.

## Los tres proyectos de vitest

| Archivo | Proyecto | Entorno | Necesita |
|---|---|---|---|
| `*.test.ts` | `unit` | node | nada |
| `*.test.tsx` | `dom` | jsdom | nada |
| `*.db.test.ts` | `db` | node | Supabase local |

`pnpm test` ejecuta los tres. `pnpm test:unit` salta `db`; `pnpm test:db` ejecuta solo `db`.

## Preparar la base local

```bash
corepack enable && pnpm install --frozen-lockfile
pnpm run supabase:start:test          # aplica supabase/migrations y supabase/seed.sql
supabase status -o env                # claves y URLs
```

`.env.local` (no se sube) necesita cuatro variables:

```
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=...        # ANON_KEY de supabase status
SUPABASE_SERVICE_ROLE_KEY=...            # SERVICE_ROLE_KEY de supabase status
TEST_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres   # DB_URL
```

Si falta algo, o la base no responde, `pnpm test:db` se detiene antes de ejecutar nada y dice
qué falta. Solo se aceptan `127.0.0.1` y `localhost`: las pruebas crean y borran usuarios y
empresas, y nunca deben apuntar a un entorno real.

## Qué da el banco (`src/test/db/harness.ts`)

| Función | Para qué |
|---|---|
| `createCompany(tag)` / `dropCompany(c)` | Empresa con los cinco roles (`owner`, `admin`, `supervisor`, `agent`, `viewer`), cada uno con sesión real (`member.client`, con RLS), y una línea de WhatsApp sintética |
| `createChat(c)` / `createContacts(c, n)` | Contacto con conversación; contactos en bloque |
| `admin` / `anonClient()` | Cliente de servicio (salta RLS) y cliente sin sesión |
| `must(query)` | Lanza si Supabase devuelve error; evita pruebas que pasan por ignorar un fallo |
| `inRollback(fn)` | SQL directo en una transacción que siempre se revierte; `as(userId)` cambia a `authenticated` con esa identidad y `as(null)` a `anon` |
| `provider` | Doble de `fetch` hacia Meta y la IA: `calls`, `meta`, `ai`, `dbFail`, `sentTo(phone)`, `reset()` |
| `inboundPayload`, `statusPayload`, `textMessage` | Cargas del webhook de WhatsApp |

El `fetch` global solo deja pasar Supabase local, `graph.facebook.com` y `api.openai.com`
(simulados). Cualquier otro destino lanza «Salida bloqueada en pruebas».

## Escribir una prueba

Dos empresas casi siempre: lo que importa es que la B no vea ni toque lo de la A.

```ts
let a: Company, b: Company;
beforeAll(async () => { a = await createCompany("a"); b = await createCompany("b"); });
afterAll(async () => { await dropCompany(a); await dropCompany(b); });

test("un agente no lee contactos de otra empresa", async () => {
  await createChat(a);
  expect(await must(b.members.agent.client.from("contacts").select("id"))).toEqual([]);
});
```

Reglas:

- Cada archivo crea y borra sus empresas. No dependas del orden entre archivos: se ejecutan
  uno tras otro contra una sola base.
- Llama a `provider.reset()` en un `beforeEach` si cambias `meta`, `ai` o `dbFail`.
- Afirma el comportamiento visible (filas, códigos de error), no la consulta usada.
- PostgREST devuelve como máximo 1000 filas por petición: una lectura sin paginar de más de
  1000 se recorta en silencio. El banco lo comprueba en `harness.db.test.ts`.

## CI

El job `Pruebas con base real` de `.github/workflows/ci.yml` arranca Supabase local, exporta las
variables anteriores, ejecuta las suites de `supabase/tests/*.sql` con `psql -v ON_ERROR_STOP=1`
y después `pnpm test:db`. El job de lint, tipos y build ejecuta `pnpm test:unit`.

## Guardias de rutas

`src/lib/auth/route-guards.test.ts` comprueba **cada verbo exportado** de cada `route.ts`
(con el AST de TypeScript), no el archivo entero: un `DELETE` sin guardia en un archivo cuyo
`GET` sí la tiene hace fallar la prueba. Un verbo declara su decisión con `withRoute`,
`requireRole`, `requirePermission` o `requireApiKey`; si es público por diseño, se añade a la
lista con la razón.

Además, `src/lib/api/route-access/route-access.db.test.ts` recorre `src/app/api` y exige que cada
verbo tenga su caso: **una ruta nueva se declara en `src/lib/api/route-access/cases.ts`**, con el
rol, el permiso o el alcance que la abre. La prueba dice qué línea falta si se olvida, y comprueba
con sesiones reales que quien no tiene ese rol queda fuera y que un recurso de otra empresa da 404.

## Tipos de la base

`src/types/database.ts` lo genera `pnpm gen:types` desde la base local migrada, sin contenedores
(`scripts/dev/gen-db-types.mjs`). `src/types/database.db.test.ts` falla si el archivo no coincide
con el esquema: tras una migración nueva, ejecuta `pnpm gen:types` y súbelo en el mismo cambio.
