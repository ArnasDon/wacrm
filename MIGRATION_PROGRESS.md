# Migration Progress — Supabase → MongoDB + Mongoose

- **Branch:** `feat/mongodb-mongoose-migration`
- **Plan:** [`MONGODB_MIGRATION_PLAN.md`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/MONGODB_MIGRATION_PLAN.md)
- **Inventory:** [`MIGRATION_INVENTORY.md`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/MIGRATION_INVENTORY.md)
- **Assumption:** No live data or real user to keep (linked Supabase project `opfenotxewwqaponkrtv` has 0 of 68 migrations applied).

## Completed

- [x] **Phase 0: Inventory** — `38410ae`
- [x] **Phase 1: Foundation and models** — `d540960`
- [x] **Phase 2: Auth and accounts** — `cec06c2`
- [x] **Phase 3 — Group 1: Contacts, tags, custom fields, notes, pipelines, deals**
  - Built `src/lib/db/repositories/contact.repo.ts`:
    - `listContacts` (replaces `filter_contacts_by_tags` RPC using `$all` on `tagIds`, phone country prefix, and **regex-escaped** search)
    - Contact CRUD with allow-lists & phone/waUserId uniqueness (`AccountConflictError`), `findContactByPhone` (`phoneVariants`), `findContactByWaUserId`
    - Atomic `addContactTagAtomic` (`$ne` + `$addToSet`, exactly-once `added: true` under concurrency) & `removeContactTagAtomic`
    - `setContactCustomValues`, tag/custom-field CRUD with cascade cleanup, `contact_notes` CRUD
  - Built `src/lib/db/repositories/pipeline.repo.ts`:
    - Pipeline & stage CRUD + transactional `reorderPipelineStages` + stage-non-empty delete guard
    - Deal CRUD enforcing `enforce_deal_pipeline_account` (`068`) and `stamp_deal_closed_at` (`059`)
  - Created REST API routes preserving snake_case shapes & RLS roles:
    - `/api/contacts`, `/api/contacts/[id]`, `/api/contacts/[id]/notes`
    - `/api/tags`, `/api/tags/[id]`
    - `/api/custom-fields`, `/api/custom-fields/[id]`
    - `/api/pipelines`, `/api/pipelines/[id]`, `/api/pipelines/[id]/stages`
    - `/api/deals`, `/api/deals/[id]`
  - Added replica-set tests `src/lib/db/repositories/crm-pipelines.test.ts` (including concurrent duplicate contact creates, concurrent duplicate tag adds, escaped regex filter, `$all` tag filter, cascade deletes, same-account pipeline/stage integrity, `closedAt` stamping, transactional stage reorder)
  - *Note:* Existing UI components that mix Group 1 tables with Group 2–6 tables (`contact-sidebar`, `conversation-list`, `automation-builder`, `broadcasts/step2-3`, `notifications/page`) will swap all browser `.from()` calls to these API routes together as Groups 2–6 land so pages stay consistent.

## Open Questions (Confirm Before Phase 4 / Deploy)

1. **Cloudinary upload limit:** Free plan caps images and `raw` files at **10 MB** (video 100 MB), while this app currently allows **16 MB**. Upgrade plan or lower limit? *(Do not change limits silently.)*
2. **Cloudinary PDF delivery:** Confirm PDF delivery is enabled on the target Cloudinary account.
3. **Upload request-size limit:** Confirm hosting request body-size limit before choosing API-route upload proxy vs server-signed direct browser upload.
4. **SMTP provider:** Which SMTP service for staging/production? *(Local mail catcher in dev, mock in tests.)*
5. **Realtime scaling:** Single app instance (in-memory SSE bus) or multiple instances (needs Redis pub/sub)?
6. **MongoDB hosting & Search:** MongoDB Atlas vs self-hosted Replica Set + `mongot` (minimum server version check required for Search/Vector Search)?

## Next Step

- **Phase 3 — Group 2:** WhatsApp config, templates, conversations, messages, reactions, quick replies, webhook, send

## Phase Status

| Phase | Status | Notes |
| --- | --- | --- |
| Phase 0: Inventory | **Done** (`38410ae`) | `MIGRATION_INVENTORY.md` + `MIGRATION_PROGRESS.md` |
| Phase 1: Foundation & Models | **Done** (`d540960`) | 34 models, integrity helpers, ESLint rule, replica-set tests |
| Phase 2: Auth & Accounts | **Done** (`cec06c2`) | Better Auth + Nodemailer + account/invite repos & tests |
| Phase 3 — Group 1: CRM & Pipelines | **Done** | `contact.repo`, `pipeline.repo`, 12 API routes, replica-set concurrency tests |
| Phase 3 — Group 2: WhatsApp & Inbox | Next | Config, templates, conversations, messages, reactions, quick replies, webhook, send |
| Phase 3 — Group 3: Broadcasts | Pending | Atomic creation, leases, idempotent counters |
| Phase 3 — Group 4: Automations & Flows | Pending | Embedded steps/nodes, cron sweeps |
| Phase 3 — Group 5: AI & RAG | Pending | Atomic reply cap, Search & Vector Search |
| Phase 3 — Group 6: Dashboard & Platform | Pending | Aggregation pipeline, notifications, `/api/v1`, webhooks, health, key rotation |
| Phase 4: Realtime & Storage | Pending | SSE + Cloudinary (confirm open questions first) |
| Phase 5: Cleanup | Pending | Ask before deleting `supabase/` |
