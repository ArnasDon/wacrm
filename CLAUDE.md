# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## What this is

Self-hostable, MIT-licensed WhatsApp CRM: a Next.js 16 App Router app on Supabase (Postgres + Auth + RLS), talking to the Meta WhatsApp Business Cloud API. Shared inbox, contacts, Kanban pipelines, broadcasts, no-code automations, a visual Flows builder, and a bring-your-own-key AI assistant. The repo is a template meant to be forked and deployed, not a product with an upstream feature backlog — see `CONTRIBUTING.md` before assuming a change belongs upstream.

## Commands

```bash
npm install                    # Node >= 22.12, npm 10.9
cp .env.local.example .env.local
npm run dev                    # Turbopack dev server, :3000
npm run build                  # production build (Next also typechecks)
npm run typecheck              # tsc --noEmit
npm run lint                   # eslint (flat config, no args)
npm test                       # vitest run — all 160 test files
npm run test:watch
npx vitest run src/lib/whatsapp/encryption.test.ts   # one test file
npm run format                 # prettier --write .
```

The CI job (`.github/workflows/ci.yml`) runs lint → typecheck → test → build with **dummy** Supabase/encryption env vars (`vitest.config.ts` mirrors them). Tests never hit Supabase or Meta; inject fakes instead of reaching for a real service.

`mcp-server/` is a separate npm package with its own scripts (`npm run build && npm start`), not part of the app build.

## Architecture

### Tenancy is the spine

Every table carries `account_id`. `profiles` holds `account_id` + `account_role`; roles are `owner | admin | agent | viewer` (`src/lib/auth/roles.ts`). RLS is on everywhere, and the service-role client bypasses it — so anything running as service role **must** filter by account explicitly.

There are two auth entry points and they are not interchangeable:

| Caller | Helper | Client | Identity |
|---|---|---|---|
| Dashboard (cookie session) | `requireRole()` / `getCurrentAccount()` in `src/lib/auth/account.ts` | `src/lib/supabase/server.ts` (RLS-scoped) | `auth.uid()` |
| Public API (bearer key) | `requireApiKey(request, scope)` in `src/lib/auth/api-context.ts` | service role | key's `accountId` |

Both throw typed errors mapped by `toErrorResponse` / `toApiErrorResponse`. Never hand-roll a 401/403 check in a route.

### Middleware

`src/middleware.ts` refreshes the Supabase session on every request and redirects unauthenticated traffic away from dashboard routes. Two invariants:

- Any response returned instead of the default one **must** carry the rotated cookies (`withRefreshedCookies`), or sessions wedge (issue #288).
- `protectedPaths` is a hardcoded list; `src/middleware.test.ts` reads `src/app/(dashboard)/` and fails when a new top-level route is missing from it.

### No server actions

The app uses **route handlers only** — there are zero `"use server"` files. Mutations are `fetch` calls to `/api/*` from client components (`src/app/(dashboard)/dashboard-shell.tsx` is the client shell; the layout above it is a server component so it can export noindex metadata). 81 files carry `"use client"`; most dashboard pages are client components that query Supabase directly through `src/lib/supabase/client.ts` (a singleton — do not create a second browser client, it causes auth-lock contention).

### The inbound webhook is the core

`src/app/api/whatsapp/webhook/route.ts` verifies the HMAC against `META_APP_SECRET` (comma-separated list supported), then hands the body to `after(...)` rather than a floating promise — on serverless the function is frozen after the response, which silently drops DB writes (issues #301/#409). Any new inbound work must be **awaited** inside that `after()` block.

From there it fans out to, in order: contact/conversation resolution (`@/lib/whatsapp/wa-identity` handles username-only senders), `runAutomationsForTrigger`, `dispatchInboundToFlows`, `dispatchInboundToAiReply`, and outbound webhook delivery (`@/lib/webhooks/deliver`). Each is fire-and-forget by contract: `runAutomationsForTrigger` must never throw.

### The engines

- **Automations** (`src/lib/automations/engine.ts`) — trigger → ordered steps stored in the DB, executed through `meta-send.ts`; results land in `automation_logs`. Wait steps are drained by `POST /api/automations/cron` guarded by `AUTOMATION_CRON_SECRET`.
- **Flows** (`src/lib/flows/engine.ts`) — a DB-stored node graph. Concurrent taps are serialised by an idempotency check on `meta_message_id`, an optimistic `current_node_key` precondition, and a unique index on one active run per contact. New node logic belongs in `engine.ts`, Meta calls in `flows/meta-send.ts`, policy in `fallback.ts`.
- Pure decision helpers are split out per domain (`steps-tree.ts`, `time-of-day.ts`, `layout.ts`) specifically so they can be unit-tested without a DB.

### Public API and MCP

`/api/v1/*` is versioned and has its own envelope (`src/lib/api/v1/respond.ts`): `{ data }` on success, `{ error: { code, message } }` on failure, `{ data, meta: { next_cursor } }` for lists. It deliberately does not reuse the dashboard's `{ error: string }` shape. Keys are `wacrm_live_*`, stored SHA-256 hashed, scoped per key (`src/lib/api-keys/scopes.ts`), and rate-limited 120/min **per process** (in-memory — `src/lib/rate-limit.ts` says what to swap in for multi-instance).

`mcp-server/` is a thin client over this API; changes to the public API contract ripple there and into `docs/public-api.md`.

### i18n

Locale is fixed at **build time** from `NEXT_PUBLIC_APP_LOCALE` (`en | pt | es | ko`) and inlined via a Turbopack alias in `next.config.ts` plus the `@app-messages` tsconfig path.

- Components use `useTranslations` / `getTranslations`.
- Non-React code (API routes, engines, validators) uses `getT(namespace)` from `src/lib/i18n/translate.ts`.
- English (`messages/en.json`) is the source of truth; `src/i18n/messages.test.ts` fails on key drift and `src/i18n/icu-safety.test.ts` fails when an ICU-hostile string (literal `{{1}}`, raw HTML) is wired to plain `t()` instead of `t.raw()` / `t.rich()`. Add keys to all four catalogues.

### Database

Migrations are hand-numbered SQL in `supabase/migrations/` and are applied **manually** by self-hosters — editing an already-shipped file does nothing for existing installs. Add a new file; bump `CHANGELOG.md` with a **Migration required** note when the schema changes, because that file is the only upgrade signal forks get.

`.github/workflows/migrations.yml` boots a clean Postgres, replays every migration in filename order (`supabase db reset`), then asserts the resulting schema with `supabase/ci/verify-schema.sql` — a typo'd `IF NOT EXISTS` object that silently no-ops will fail there, not in production. `supabase/config.toml` exists only for this check; hosted-project settings live in the dashboard.

### Security primitives already in place

WhatsApp tokens are AES-256-GCM encrypted with `ENCRYPTION_KEY` (`src/lib/whatsapp/encryption.ts`); rotating that key orphans every stored token. Outbound webhook URLs go through an SSRF guard (`src/lib/webhooks/ssrf.ts`). Security headers and a report-only CSP live in `next.config.ts`.

## Conventions

- **Imports** use `@/` (`./src/*`). Files are kebab-case; tests sit next to the code as `*.test.ts`.
- **Immutability and named constants** over magic values; don't extract helpers speculatively.
- **Comments explain why** — this codebase is unusually heavy on issue-referenced rationale (`(issue #288)`, GHSA ids). Keep that habit when fixing a real bug; it is load-bearing history.
- **Commits** are Conventional Commits (`fix(webhook): …`, `feat: …`, `chore(deps): …`); the body explains why. PRs target `main`, one logical change each.
- **Docs** that govern runtime behaviour for forkers belong in `docs/*.md` (`public-api.md`, `multi-waba.md`, `auth-emails.md`, `mcp.md`, `docker.md`, `whatsapp-connection-troubleshooting.md`).

## Gotchas

- `AGENTS.md` warns this is not the Next.js you know: read `node_modules/next/dist/docs/` before using unfamiliar APIs. `next.config.ts` sets `agentRules: false` so `next dev` does not overwrite it.
- The browser Supabase client is a module singleton — reuse it.
- `ENCRYPTION_KEY` and `META_APP_SECRET` are read at module load; tests rely on the dummy values in `vitest.config.ts` and `ci.yml` staying identical.
- Route-gating is cosmetic: `useCan` and `GatedButton` hide UI, but every API route re-checks role server-side. Never treat a hidden button as authorization.
- `npm run lint` has a pre-existing warning backlog; the PR template asks only that you add no new errors.
- The clone URL in `README.md` and `CONTRIBUTING.md` quick-starts is the literal placeholder `https://github.com/<your-username>/wacrm.git` — substituting your own fork's owner/repo is a required manual step. When quoting a getting-started command to someone, always replace the placeholder; the bare URL returns HTTP 400 from GitHub.
- Next 16 renamed the `middleware` file convention to `proxy` (`src/proxy.ts`, exporting `proxy`); this repo still ships `src/middleware.ts`, so every `next dev` start logs a deprecation warning. Migrate with `npx @next/codemod@canary middleware-to-proxy .` when you touch that file, and treat the `middleware`/Edge-Runtime/`allowedDevOrigins` startup warnings as expected, not failures.
