# DaniConnect / WACRM baseline status

**Date:** 2026-12-14  
**Stage:** Section 2 — standard WACRM install (pre-custom features)

## Revision

| Item | Value |
| --- | --- |
| Upstream | https://github.com/ArnasDon/wacrm |
| Commit | `183b310aa964088da1bd8acd35d97536b38ba76f` (2026-12-12) |
| Package | wacrm@0.8.0 |
| Branch | `daniconnect` (customization) |
| Upstream remote | `upstream` → ArnasDon/wacrm |
| Node / npm | v24.13.0 / 11.6.2 (engines: Node >=22.12.0) |
| License | MIT (preserved) |

## Supabase

| Item | Value |
| --- | --- |
| Project ref | `gnswonieyxnqksfgeuut` |
| URL | `https://gnswonieyxnqksfgeuut.supabase.co` |
| Migrations applied | `001` … `069` (verified via MCP) |
| RLS | Enabled on public tables |

## Local setup

- `.env.local` created from `.env.example` (gitignored)
- `ENCRYPTION_KEY` generated (64 hex)
- `AUTOMATION_CRON_SECRET` generated
- Local `META_APP_SECRET` placeholder set (not a real Meta secret — live WhatsApp blocked until real value)
- `SUPABASE_SERVICE_ROLE_KEY` still placeholder — **owner must paste**

## Checks

| Check | Result |
| --- | --- |
| `npm ci` | Pass |
| `npm run typecheck` | Pass |
| `npm run lint` | Pass with upstream warnings only |
| `npm test` | 2026 passed / 1 failed (AI usage truncation timeout) |
| `npm run build` | Pass (Next.js 16.4.6) |
| Dev server | http://localhost:3000 — Ready |
| `/` → `/login` | Pass |
| `/signup` | Pass (form renders; Supabase rejects `.test` / `example.com` emails) |
| `/contacts` unauthenticated | Pass — redirects to `/login` |
| `/api/health` | 503 degraded — expected until valid `SUPABASE_SERVICE_ROLE_KEY` |
| Authenticated dashboard tour | Blocked — need service role or owner signup with accepted email |
| Live WhatsApp | Not verified (no real Meta credentials) |
| Tenant RLS SQL CI script | Not run against live DB (destructive CI setup; deferred) |

## Security advisories noted

Upstream published advisories through Dec 2026; migrations through `069` are applied on this project (includes storage/private-bucket and related hardening). Do not treat this as a full advisory audit.

## Owner actions remaining

See section at end of agent baseline report / `OWNER_ACTIONS.md`.
