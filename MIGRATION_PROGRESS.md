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
- [x] **Phase 3 — Group 4: Automations, flows, cron routes**
  - Built `src/lib/db/repositories/automation.repo.ts`:
    - Embedded `steps[]` with stable string UUID IDs preserved on updates
    - Atomic `incrementAutomationExecutionCount` (`007`)
    - `parkPendingAutomationExecution` enforcing unique pending wait per `(automationId, contactId, parkedStepId)` (`065`)
    - Named cron-sweep `claimNextDuePendingExecution` (atomic `pending → running`)
  - Built `src/lib/db/repositories/flow.repo.ts`:
    - Embedded `nodes[]` with stable string UUID IDs preserved on updates
    - Transactional `replaceFlowGraph` (replaces `052` + `058`: atomically updates `nodes[]` + metadata and cancels active `flow_runs` whose `currentNodeKey` was removed)
    - Optimistic `advanceFlowRunOptimistic` (guarded by `transitionSeq`)
    - Named cron-sweep aggregation `listTimedOutFlowRuns` (exact `058` timeout clamping 0..87600h, default 24h)
  - Added replica-set concurrency tests: `src/lib/db/repositories/automation-flow.test.ts`

## Open Questions (Confirm Before Phase 4 / Deploy)

1. **Cloudinary upload limit:** Free plan caps images and `raw` files at **10 MB** (video 100 MB), while this app currently allows **16 MB**. Upgrade plan or lower limit? *(Do not change limits silently.)*
2. **Cloudinary PDF delivery:** Confirm PDF delivery is enabled on the target Cloudinary account.
3. **Upload request-size limit:** Confirm hosting request body-size limit before choosing API-route upload proxy vs server-signed direct browser upload.
4. **SMTP provider:** Which SMTP service for staging/production? *(Local mail catcher in dev, mock in tests.)*
5. **Realtime scaling:** Single app instance (in-memory SSE bus) or multiple instances (needs Redis pub/sub)?
6. **MongoDB hosting & Search:** MongoDB Atlas vs self-hosted Replica Set + `mongot` (minimum server version check required for Search/Vector Search)?

## Next Step

- **Phase 3 — Group 5:** AI config, knowledge, auto-reply, usage (`ai.repo.ts`, atomic `claimAiReplySlot`, lexical `$text` fallback + Atlas `$search`/`$vectorSearch` pipeline builders)

## Phase Status

| Phase | Status | Notes |
| --- | --- | --- |
| Phase 0: Inventory | **Done** (`38410ae`) | `MIGRATION_INVENTORY.md` + `MIGRATION_PROGRESS.md` |
| Phase 1: Foundation & Models | **Done** (`d540960`) | 34 models, integrity helpers, ESLint rule, replica-set tests |
| Phase 2: Auth & Accounts | **Done** (`cec06c2`) | Better Auth + Nodemailer + account/invite repos & tests |
| Phase 3 — Group 1: CRM & Pipelines | **Done** (`53a3623`) | `contact.repo`, `pipeline.repo`, 12 API routes, replica-set tests |
| Phase 3 — Group 2: WhatsApp & Inbox | **Done** (`0cfc1dd`) | `whatsapp.repo`, `inbox.repo`, 5 API routes, quick-replies migrated |
| Phase 3 — Group 3: Broadcasts | **Done** (`a3e2d7e`) | `broadcast.repo`, 3 API routes, replica-set concurrency tests |
| Phase 3 — Group 4: Automations & Flows | **Done** | `automation.repo`, `flow.repo`, replica-set concurrency tests |
| Phase 3 — Group 5: AI & RAG | Next | Atomic reply cap, Search & Vector Search |
| Phase 3 — Group 6: Dashboard & Platform | Pending | Aggregation pipeline, notifications, `/api/v1`, webhooks, health, key rotation |
| Phase 4: Realtime & Storage | Pending | SSE + Cloudinary (confirm open questions first) |
| Phase 5: Cleanup | Pending | Ask before deleting `supabase/` |
