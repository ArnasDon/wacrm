# Migration Progress — Supabase → MongoDB + Mongoose

- **Branch:** `feat/mongodb-mongoose-migration`
- **Plan:** [`MONGODB_MIGRATION_PLAN.md`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/MONGODB_MIGRATION_PLAN.md)
- **Inventory:** [`MIGRATION_INVENTORY.md`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/MIGRATION_INVENTORY.md)
- **Assumption:** No live data or real user to keep (linked Supabase project `opfenotxewwqaponkrtv` has 0 of 68 migrations applied).

## Completed

- [x] **Phase 0: Inventory** — `38410ae`
- [x] **Phase 1: Foundation and models** — `d540960`
- [x] **Phase 2: Auth and accounts** — `cec06c2`
- [x] **Phase 3 — Group 1: Contacts, tags, custom fields, notes, pipelines, deals** — `53a3623`
- [x] **Phase 3 — Group 2: WhatsApp config, templates, conversations, messages, reactions, quick replies, webhook, send** — `0cfc1dd`
- [x] **Phase 3 — Group 3: Broadcasts** — `a3e2d7e`
- [x] **Phase 3 — Group 4: Automations, flows, cron routes** — `81456e6`
- [x] **Phase 3 — Group 5: AI config, knowledge, auto-reply, usage** — `c389d96`
- [x] **Phase 3 — Group 6: Dashboard, notifications, presence, API keys, webhooks, health, key rotation** — `c5a718d`
- [x] **Phase 4: Realtime (SSE) and storage (Cloudinary)**
  - Installed `cloudinary@2.12.0` and built server-only `src/lib/storage/cloudinary.ts` (`type: "authenticated"`, audio→`video`, docs→`raw`, originals without transforms, expiring `private_download_url` with `expires_at`, exact migration 008/016/023/039 MIME & size allow-lists)
  - Built `src/lib/storage/cloudinary-mirror.ts` (`MirrorStorage` adapter for inbound WhatsApp mirroring)
  - Built `POST /api/media/upload` and added `DELETE /api/media/[bucket]/[...path]`
  - Rewired `src/lib/storage/media-access.ts`, `src/app/api/media/[bucket]/[...path]/route.ts`, `src/lib/storage/upload-media.ts`, and `src/components/settings/profile-form.tsx` off Supabase Storage to Cloudinary + `media_assets`
  - Built post-commit realtime event bus (`src/lib/realtime/bus.ts` with Redis-ready `RealtimeTransport` seam), authenticated `GET /api/realtime/stream` (strict `accountId` + per-user `notifications` filtering, heartbeat, abort cleanup), and multiplexed client SSE helper (`src/lib/realtime/client.ts`)
  - Replaced all 7 `.channel()` subscriptions (`use-realtime`, `use-presence`, `use-total-unread`, `use-unread-notifications`, `use-browser-notifications`, `message-thread` reactions, `notifications/page`) keeping reconnect resync
  - Added post-commit event publishing in `inbox.repo.ts`, `conversations/route.ts`, `notifications/route.ts`, and `presence/route.ts`
  - Enriched `GET /api/notifications?include_refs=1` and added `GET /api/conversations?unread_only=1`
  - Added tests: `cloudinary.test.ts`, `api/media/upload/route.test.ts`, updated `api/media/[bucket]/[...path]/route.test.ts`, and `realtime/bus.test.ts` (all passing)

## Open Questions (Confirm Before Phase 5 / Deploy)

1. **Cloudinary upload limit:** Free plan caps images and `raw` files at **10 MB** (video 100 MB), while this app currently enforces **16 MB**. Upgrade plan or lower limit? *(Did not change limits silently.)*
2. **Cloudinary PDF delivery:** Confirm PDF delivery is enabled on the target Cloudinary account.
3. **Upload request-size limit:** Confirm hosting request body-size limit before deciding whether `/api/media/upload` proxy suffices vs server-signed direct browser upload.
4. **SMTP provider:** Which SMTP service for staging/production? *(Local mail catcher in dev, mock in tests.)*
5. **Realtime scaling:** Single app instance (in-memory SSE bus) or multiple instances (needs Redis pub/sub via `REDIS_URL`)?
6. **MongoDB hosting & Search:** MongoDB Atlas vs self-hosted Replica Set + `mongot` (minimum server version check required for Search/Vector Search)?
7. **Deleting `supabase/`:** Confirm before deleting the `supabase/` directory in Phase 5.

## Next Step

- **Phase 5: Wire remaining legacy server routes/engines & browser `.from()` calls + Cleanup**
  - Migrate remaining legacy server routes/engines off Supabase (`@supabase/supabase-js`, 5 `supabaseAdmin()` singletons, `@deprecated` `AccountContext.supabase` / `getSessionUser().supabase` seams)
  - Migrate remaining browser `.from()` calls in `src/app/(dashboard)/`, `src/components/`, and `src/hooks/` to `/api/*`
  - Update `.env.example`, `docker-compose.yml`, `next.config.ts` CSP headers (actual Cloudinary hosts), and `README.md`
  - Remove `@supabase/supabase-js`, `@supabase/ssr`, `src/lib/supabase/*` *(ask before deleting `supabase/`)*
  - Run `typecheck`, `lint`, full `test`, `build`, and smoke test all features incl. `mcp-server/`

## Phase Status

| Phase | Status | Notes |
| --- | --- | --- |
| Phase 0: Inventory | **Done** (`38410ae`) | `MIGRATION_INVENTORY.md` + `MIGRATION_PROGRESS.md` |
| Phase 1: Foundation & Models | **Done** (`d540960`) | 34 models, integrity helpers, ESLint rule, replica-set tests |
| Phase 2: Auth & Accounts | **Done** (`cec06c2`) | Better Auth + Nodemailer + account/invite repos & tests |
| Phase 3 — Group 1: CRM & Pipelines | **Done** (`53a3623`) | `contact.repo`, `pipeline.repo`, 12 API routes, replica-set tests |
| Phase 3 — Group 2: WhatsApp & Inbox | **Done** (`0cfc1dd`) | `whatsapp.repo`, `inbox.repo`, 5 API routes, quick-replies migrated |
| Phase 3 — Group 3: Broadcasts | **Done** (`a3e2d7e`) | `broadcast.repo`, 3 API routes, replica-set concurrency tests |
| Phase 3 — Group 4: Automations & Flows | **Done** (`81456e6`) | `automation.repo`, `flow.repo`, replica-set concurrency tests |
| Phase 3 — Group 5: AI & RAG | **Done** (`c389d96`) | `ai.repo`, atomic cap, Search/Vector builders + `$text` fallback |
| Phase 3 — Group 6: Dashboard & Platform | **Done** (`c5a718d`) | `platform.repo`, `dashboard.repo`, `/api/health` & `reencrypt-secrets` migrated |
| Phase 4: Realtime & Storage | **Done** | SSE bus/stream + 7 subscriptions + Cloudinary authenticated storage |
| Phase 5: Cleanup & Rewiring | Next | Wire remaining legacy routes/UI + remove Supabase (ask before deleting `supabase/`) |
