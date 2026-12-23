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
- [x] **Phase 3 — Group 6: Dashboard, notifications, presence, API keys, webhooks, health, key rotation**
  - Built `src/lib/db/repositories/platform.repo.ts`:
    - `probeMongoDatabase` (`ping` with timeout for `/api/health`)
    - Notifications (per-user `accountId` + `userId` isolation, allow-listed `readAt` only matching `064`)
    - `touchPresence` & `listAccountPresence`
    - API keys CRUD + named `findActiveApiKeyByHash` + `touchApiKeyLastUsed`
    - Webhook endpoints CRUD + atomic `recordWebhookFailure` (auto-disables at `maxFailures`, never re-enables)
    - `media_assets` metadata CRUD (ready for Phase 4 Cloudinary)
    - `reencryptAllSecrets` (dry-run & live)
  - Built `src/lib/db/repositories/dashboard.repo.ts`:
    - Timezone-aware `getDashboardOverview` aggregation (`$dateTrunc` with `timezone`)
  - Migrated `/api/health` (+ `route.test.ts`) and `scripts/reencrypt-secrets.mts` directly to MongoDB
  - Created `/api/notifications`, `/api/presence`, `/api/dashboard/overview`
  - Added replica-set concurrency tests: `src/lib/db/repositories/platform-dashboard.test.ts`

## Open Questions (Confirm Before Phase 4 / Deploy)

1. **Cloudinary upload limit:** Free plan caps images and `raw` files at **10 MB** (video 100 MB), while this app currently allows **16 MB**. Upgrade plan or lower limit? *(Do not change limits silently.)*
2. **Cloudinary PDF delivery:** Confirm PDF delivery is enabled on the target Cloudinary account.
3. **Upload request-size limit:** Confirm hosting request body-size limit before choosing API-route upload proxy vs server-signed direct browser upload.
4. **SMTP provider:** Which SMTP service for staging/production? *(Local mail catcher in dev, mock in tests.)*
5. **Realtime scaling:** Single app instance (in-memory SSE bus) or multiple instances (needs Redis pub/sub)?
6. **MongoDB hosting & Search:** MongoDB Atlas vs self-hosted Replica Set + `mongot` (minimum server version check required for Search/Vector Search)?

## Next Step

- **Phase 4: Realtime and storage**
  - Build post-commit SSE bus (`src/lib/realtime/bus.ts`) + authenticated `/api/realtime/stream` endpoint (account-scoped, and user-scoped for notifications)
  - Replace all 7 `.channel()` subscriptions (`use-realtime`, `use-presence`, `use-total-unread`, `use-unread-notifications`, `use-browser-notifications`, `message-thread`, `notifications/page`) keeping resync on reconnect
  - Build `src/lib/storage/cloudinary.ts` (`type: "authenticated"`, `private_download_url` w/ `expires_at` 15m UI / 24h Meta, audio→`video`, docs→`raw`) and wire `/api/media/[bucket]/[...path]`
  - **Confirm Cloudinary 10 MB vs 16 MB limit and PDF delivery setting before Phase 4 production use!**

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
| Phase 3 — Group 6: Dashboard & Platform | **Done** | `platform.repo`, `dashboard.repo`, `/api/health` & `reencrypt-secrets` migrated |
| Phase 4: Realtime & Storage | Next | SSE + Cloudinary |
| Phase 5: Cleanup | Pending | Wire remaining legacy routes/UI + remove Supabase (ask before deleting `supabase/`) |
