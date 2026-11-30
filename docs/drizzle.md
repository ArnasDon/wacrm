# Drizzle ORM

Drizzle is a typed, server-only Postgres layer that sits next to the Supabase
clients. It does not replace them.

## When to use which

| Use                                                  | For                                                                                                                           |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `@supabase/ssr` / `@supabase/supabase-js` (anon key) | Anything acting for a signed-in user: pages, hooks, user-session API routes. RLS enforces tenant isolation.                   |
| `withDb()` from `@/lib/db`                           | Trusted server work: cron routes, queue workers, webhooks, admin jobs, where you would otherwise use the service-role client. |

Drizzle connects with the Postgres role in `SUPABASE_DB_URL`, which **bypasses
RLS**. Every Drizzle query must filter by `account_id` (or an equivalent
tenant key) itself, and must never be reachable from a user-session code path
without that scoping.

## Setup

1. Set `SUPABASE_DB_URL` in `.env.local` to the **transaction pooler** string
   (Supabase Dashboard → Connect → Transaction pooler, port 6543, user
   `postgres.<project-ref>`). The direct `db.<ref>.supabase.co:5432` host is
   IPv6-only and will not resolve on most networks or from Cloudflare Workers.
2. `npm run setup:production` syncs `SUPABASE_DB_URL` to the
   `architech-wacrm` Worker as a secret. Never put it in `wrangler.jsonc`
   `vars`.

## Schema

- `supabase/migrations/*.sql` is the source of truth. CI replays it.
- `src/db/schema.ts` and `src/db/relations.ts` are generated from the live
  database with `npm run db:pull` (`public` schema only, snake_case column
  keys so rows match supabase-js shapes). Re-run it after every migration and
  commit the result.
- `db:pull` runs `scripts/drizzle-postpull.mjs` afterwards to patch what
  drizzle-kit can't introspect: foreign keys to Supabase `auth.users` (mapped
  to `authUsers` from `drizzle-orm/supabase`) and `tsvector` columns (custom
  type in `src/lib/db/custom-types.ts`). It fails loudly on any other
  unparsed type.
- drizzle-kit needs prepared statements, which the transaction pooler doesn't
  support, so `drizzle.config.ts` swaps port 6543 for the session pooler
  (5432) on the same host. The app runtime stays on 6543 with
  `prepare: false`.
- Never run `drizzle-kit push`, `generate`, or `migrate` against the hosted
  database.
- `npm run db:studio` opens Drizzle Studio against the same database. It has
  full write access; treat it like a production SQL console.

## Usage

```ts
import { and, eq } from 'drizzle-orm';
import { automation_pending_executions as pending } from '@/db/schema';
import { withDb } from '@/lib/db';

const rows = await withDb((db) =>
  db
    .select()
    .from(pending)
    .where(
      and(eq(pending.account_id, accountId), eq(pending.status, 'pending'))
    )
);
```

`withDb()` opens a connection per call and closes it afterwards. Cloudflare
Workers bind TCP sockets to the request that opened them, so a cached
module-level client would fail on later requests. Group related queries
inside one `withDb()` callback rather than calling it in a loop. If
connection setup becomes a bottleneck, switch to a Hyperdrive binding on the
`architech-wacrm` Worker.

## Current usage

- `GET /api/automations/cron` reads due `automation_pending_executions` rows
  through Drizzle (service-role-only table, no user RLS policies).
