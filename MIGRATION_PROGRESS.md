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
- [x] **Phase 3 — Group 2: WhatsApp config, templates, conversations, messages, reactions, quick replies, webhook, send**
  - Built `src/lib/db/repositories/whatsapp.repo.ts`:
    - `getWhatsappConfig`, named webhook lookup `findWhatsappConfigByPhoneNumberId`, cross-account claim check `findPhoneNumberIdClaimedByOtherAccount`, `upsertWhatsappConfig`, `deleteWhatsappConfig`
    - Template CRUD + named webhook lookup `findMessageTemplateByMetaId`, unique `(accountId, name, language)` & `buttons` ≤ 10
  - Built `src/lib/db/repositories/inbox.repo.ts`:
    - Race-safe `findOrCreateConversation`, atomic `bumpConversationOnInbound` (replaces RPC `037`), `reopenClosedConversation`
    - `updateConversation` enforcing `enforce_conversation_assignee_membership` (`055`), `notify_conversation_assigned` (`027`/`055`), and `stamp_conversation_closed_at` (`059`)
    - Idempotent `insertInboundMessageIdempotent`, transactional `createOutboundMessage` (`lastReplyAt`), monotonic `updateMessageStatusByWamid`, `deleteMessage`
    - `bufferPendingMessageStatus` / `drainPendingMessageStatuses` (idempotent buffering & transactional replay)
    - `upsertMessageReaction` (respects one-agent-reaction-per-message partial unique index `054`), `removeMessageReaction`, `listReactionsForConversation`
    - Full `quick_replies` CRUD
  - Created `/api/conversations`, `/api/conversations/[id]`, `/api/conversations/[id]/messages`, `/api/conversations/[id]/reactions`, `/api/templates`
  - Migrated `/api/quick-replies` and `/api/quick-replies/[id]` directly to `inbox.repo.ts` (zero Supabase calls left) and updated `quick-replies/[id]/route.test.ts`
  - Added replica-set concurrency tests `src/lib/db/repositories/whatsapp-inbox.test.ts` (5 parallel inbound bumps, concurrent `findOrCreateConversation`, concurrent duplicate inbound `wamid`, pending status buffer/replay/no-regression, assignee check + notification + one-agent-reaction, template/quick-reply validation)

## Open Questions (Confirm Before Phase 4 / Deploy)

1. **Cloudinary upload limit:** Free plan caps images and `raw` files at **10 MB** (video 100 MB), while this app currently allows **16 MB**. Upgrade plan or lower limit? *(Do not change limits silently.)*
2. **Cloudinary PDF delivery:** Confirm PDF delivery is enabled on the target Cloudinary account.
3. **Upload request-size limit:** Confirm hosting request body-size limit before choosing API-route upload proxy vs server-signed direct browser upload.
4. **SMTP provider:** Which SMTP service for staging/production? *(Local mail catcher in dev, mock in tests.)*
5. **Realtime scaling:** Single app instance (in-memory SSE bus) or multiple instances (needs Redis pub/sub)?
6. **MongoDB hosting & Search:** MongoDB Atlas vs self-hosted Replica Set + `mongot` (minimum server version check required for Search/Vector Search)?

## Next Step

- **Phase 3 — Group 3:** Broadcasts (`broadcast.repo.ts`, transactional creation, atomic delivery leases, idempotent status/counter transitions, concurrency tests)

## Phase Status

| Phase | Status | Notes |
| --- | --- | --- |
| Phase 0: Inventory | **Done** (`38410ae`) | `MIGRATION_INVENTORY.md` + `MIGRATION_PROGRESS.md` |
| Phase 1: Foundation & Models | **Done** (`d540960`) | 34 models, integrity helpers, ESLint rule, replica-set tests |
| Phase 2: Auth & Accounts | **Done** (`cec06c2`) | Better Auth + Nodemailer + account/invite repos & tests |
| Phase 3 — Group 1: CRM & Pipelines | **Done** (`53a3623`) | `contact.repo`, `pipeline.repo`, 12 API routes, replica-set tests |
| Phase 3 — Group 2: WhatsApp & Inbox | **Done** | `whatsapp.repo`, `inbox.repo`, 5 new API routes, quick-replies migrated, replica-set tests |
| Phase 3 — Group 3: Broadcasts | Next | Atomic creation, leases, idempotent counters |
| Phase 3 — Group 4: Automations & Flows | Pending | Embedded steps/nodes, cron sweeps |
| Phase 3 — Group 5: AI & RAG | Pending | Atomic reply cap, Search & Vector Search |
| Phase 3 — Group 6: Dashboard & Platform | Pending | Aggregation pipeline, notifications, `/api/v1`, webhooks, health, key rotation |
| Phase 4: Realtime & Storage | Pending | SSE + Cloudinary (confirm open questions first) |
| Phase 5: Cleanup | Pending | Ask before deleting `supabase/` |
