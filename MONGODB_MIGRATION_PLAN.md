# wacrm: Supabase → MongoDB + Mongoose Migration Plan

> **Instructions for an AI coding agent / engineering team.**
> Replace **every** Supabase dependency in this repository: Postgres/PostgREST, Auth, RLS, Storage, Realtime, RPCs, triggers, full-text search, and `pgvector`.
> **User-facing behavior, API URLs, and response shapes stay the same.**

---

## 1. Source of Truth & Scope

**Source of truth (in strict order):**
1. The repository code and `supabase/migrations/`
2. [`SUPABASE_README.md`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/SUPABASE_README.md)
3. This plan

If any source disagrees, **follow the code and report the difference.**

**Assumption:** There is no live data or real user to keep (linked Supabase project `opfenotxewwqaponkrtv` currently has 0 of 68 migrations applied). **If you find evidence otherwise, stop and ask.**

### Verified Codebase Footprint *(re-verify every count in Phase 0)*

| Metric | Count | Migration Impact |
| --- | ---: | --- |
| SQL tables (`supabase/migrations/001–070`) | **37** | Map to **33 app Mongoose collections** (4 child/join tables embedded) + Better Auth collections |
| Migration SQL files | **68** | Replaced by Mongoose schemas, index sync script, and tests |
| Direct **browser/client** `.from('...')` queries | **126 calls across 35 files** | Move behind Next.js API routes / Server Actions |
| **Server-side** `.from('...')` queries | **303 calls across 88 files** | Rewrite to Mongoose repository functions |
| App-called Postgres RPCs | **22** | Replace with atomic conditional updates, aggregations, or replica-set transactions |
| RLS policies | **76** | Reproduce every rule server-side (including per-user rules like `notifications`) |
| Database triggers | **10+** | Move to explicit domain service / repository logic |
| Private Storage buckets | **3** (`avatars`, `flow-media`, `chat-media`) | Move to **Cloudinary** (`type: "authenticated"`) behind `/api/media/[bucket]/[...path]` |
| Realtime subscriptions | **7 channels / 6 tables** | Replace with authenticated **SSE** (post-commit publish) |
| Related Vitest test files | **~133** | Update to test Mongoose repositories against a replica set |

---

## 2. Working Rules

- Work on a **new Git branch**. Do **one phase at a time, in order**, and commit after each phase.
- After each phase, run `npm run typecheck`, `npm run lint`, and `npm run test`. Report **what passed, what failed, and what was skipped**. Hybrid code may not run end-to-end before Phase 5 — **never claim it does without testing**.
- **Never** delete, skip, or weaken a test to make it pass.
- **Ask before:**
  - Deleting `supabase/`
  - Touching any remote database or service
  - Using production credentials
  - Changing a public API contract
- **Never** run `supabase db push`, and **never** print or commit secrets.
- Check **current official docs** before using a library API (`mongoose`, `better-auth`, `cloudinary`, `nodemailer`, MongoDB Search / Vector Search).
- Maintain **`MIGRATION_PROGRESS.md`** throughout the migration with finished items, open questions, and the next step.

---

## 3. Architecture Decisions (Locked In)

| Area | Choice | Notes |
| --- | --- | --- |
| **Database** | **MongoDB Replica Set + Mongoose** | Transactions and Change Streams require a replica set (Atlas or self-hosted RS). |
| **Auth** | **Better Auth** (MongoDB adapter) | `bcrypt` is not needed unless Better Auth requires it. Manages auth/session collections. |
| **Storage** | **Cloudinary** (`cloudinary` Node SDK) | Authenticated private assets + expiring download URLs — see [Section 4A](#4a-storage-cloudinary). |
| **Realtime** | **Server-Sent Events (SSE)** | Add **Redis pub/sub** if deploying more than one app instance. |
| **Search** | **MongoDB Search & Vector Search** | Self-hosted requires **`mongot`** (check minimum MongoDB server version). |
| **Email** | **Nodemailer** over SMTP | Used by Better Auth verification and password reset hooks — see [Section 4B](#4b-email-nodemailer). |

### Open Questions to Confirm With the User Before Phase 2 / 4
1. **Cloudinary upload limit:** Free plan caps images and `raw` files at **10 MB** (video 100 MB), while this app currently allows **16 MB**. Ask whether to upgrade the Cloudinary plan or lower the limit — **do not change limits silently**.
2. **Cloudinary PDF delivery setting:** Confirm PDF delivery is enabled/allowed for the account.
3. **Upload hosting request-size limit:** Check hosting body-size limits before choosing API-route upload proxy vs server-signed direct browser upload.
4. **SMTP service:** Ask which SMTP provider to use in staging/production (local mail catcher in dev, mock in tests).
5. **Single vs multi-instance deployment:** Confirm whether SSE needs Redis pub/sub.
6. **Self-hosted `mongot` vs MongoDB Atlas:** Confirm search/vector hosting target and minimum MongoDB version.

---

## 4. Non-Negotiable Invariants (Must Always Hold)

1. **`_id` is a string UUID**, exposed as `id`. Keep existing field names in API responses (map internal camelCase to current `snake_case`).
2. **Only `src/lib/db/repositories/` imports Mongoose models.** Enforce with an ESLint `no-restricted-imports` rule.
3. **Every tenant query includes `accountId`**, taken from the verified session or API key — **never** from request input. Exceptions (cron sweeps, webhook lookup by `phone_number_id`, API key lookup) must be **named functions with an explanatory comment**.
4. **Never pass a raw request body into an update.** Use explicit field allow-lists. Users cannot change `accountId`, `accountRole`, `role`, or `ownerUserId` directly.
5. **Role hierarchy is `viewer < agent < admin < owner`.** Read all **76 RLS policies** in `supabase/migrations/` and reproduce every rule — including per-user rules such as `notifications` (e.g., `authenticated` can only update `read_at`).
6. **Keep existing AES-256-GCM encryption and key rotation** (`src/lib/whatsapp/encryption.ts`, `ENCRYPTION_KEY`, `ENCRYPTION_KEYS`).
7. **Keep `/api/media/[bucket]/[...path]` URLs**, ownership checks, cookie **and** API key (`messages:read`) access, and signed URL lifetimes (**15 min UI**, **24 h Meta**).
8. **Never embed unbounded data** (`messages`, `broadcast_recipients`, `automation_logs`, `flow_run_events`, etc.).

---

## 4A. Storage: Cloudinary

- **Server-side only** in `src/lib/storage/cloudinary.ts`. The API secret **never** reaches the browser.
- Browser uploads go through an API route or a server-signed upload — **check the hosting request size limit** before choosing.
- Upload every asset with **`type: "authenticated"`** (not public).
- Keep the logical `<bucket>/<path>` as the app key, and persist metadata alongside it:
  - `public_id`
  - `resource_type`
  - `delivery_type` (`"authenticated"`)
  - `format`
- **`/api/media/[bucket]/[...path]`** verifies caller ownership, then redirects to an **expiring download URL** via `private_download_url` with `expires_at` (**15 min UI**, **24 h Meta**).
  - **Do NOT use a plain signed delivery URL** — plain signed delivery URLs do not expire.
- Resource types:
  - **Audio** → `resource_type: "video"`
  - **Documents** → `resource_type: "raw"`
  - **Images** → `resource_type: "image"`
  - Store **originals without transformations**.
- Verify that **Meta Cloud API can fetch each media type** with the correct `Content-Type`, and that **browser preview and playback work** (images, video, voice notes, PDFs/documents).
- **Size limits:** Cloudinary Free caps images and raw files at **10 MB** (video 100 MB), while `wacrm` currently allows **16 MB** (`chat-media` / `flow-media`). **Ask the user** whether to upgrade the plan or lower the limit — never change silently.
- Check the Cloudinary account's **PDF delivery setting**.
- **Env vars:**
  - `CLOUDINARY_CLOUD_NAME`
  - `CLOUDINARY_API_KEY`
  - `CLOUDINARY_API_SECRET`
- **CSP (`next.config.ts`):** Allow only the Cloudinary hosts actually used (`connect-src`, `img-src`, `media-src`).

---

## 4B. Email: Nodemailer

- **Server-side only** in `src/lib/email/mailer.ts`, called from Better Auth's **email verification** and **password reset** hooks.
- **Env vars:**
  - `SMTP_HOST`
  - `SMTP_PORT`
  - `SMTP_SECURE`
  - `SMTP_USER`
  - `SMTP_PASS`
  - `EMAIL_FROM`
- **Ask the user** which SMTP service to use for production. Use a **local mail catcher** in development (e.g., Mailpit in Docker Compose) and a **mock** in automated tests.
- **Security rules:**
  - Never log tokens, verification/reset links, or SMTP credentials.
  - Rate-limit resend-verification and password-reset requests.
  - Never reveal whether an email address is registered (identical response/status).

---

## 5. Target Folder Layout

```text
src/
  lib/
    db/
      mongoose.ts                  # Cached connection singleton (HMR + serverless safe)
      transaction.ts               # withTransaction(fn) via mongoose.startSession()
      models/                      # Imported ONLY by src/lib/db/repositories/ (ESLint rule)
        account.model.ts
        profile.model.ts
        account-invitation.model.ts
        member-presence.model.ts
        contact.model.ts           # Embeds tagIds + customValues
        tag.model.ts
        custom-field.model.ts
        contact-note.model.ts
        conversation.model.ts
        message.model.ts
        message-reaction.model.ts
        quick-reply.model.ts
        whatsapp-config.model.ts
        message-template.model.ts
        pending-message-status.model.ts
        pipeline.model.ts
        pipeline-stage.model.ts
        deal.model.ts
        broadcast.model.ts
        broadcast-recipient.model.ts
        automation.model.ts        # Embeds steps[] (stable step IDs)
        automation-pending-execution.model.ts
        automation-log.model.ts
        flow.model.ts              # Embeds nodes[] (stable node IDs)
        flow-run.model.ts
        flow-run-event.model.ts
        ai-config.model.ts
        ai-knowledge-document.model.ts
        ai-knowledge-chunk.model.ts
        ai-usage-log.model.ts
        api-key.model.ts
        webhook-endpoint.model.ts
        notification.model.ts
        media-asset.model.ts       # Tracks logical <bucket>/<path> → Cloudinary metadata
        index.ts
      repositories/                # All data access lives here; mandatory accountId scoping
    auth/
      auth.ts                      # Better Auth config + MongoDB adapter + email hooks
      ...
    email/
      mailer.ts                    # Server-only Nodemailer helper
    storage/
      cloudinary.ts                # Server-only Cloudinary SDK wrapper
    realtime/
      bus.ts                       # Post-commit event publisher (EventEmitter / Redis)
```

---

## 6. Schema Mapping Reference (37 SQL Tables → 33 App Collections)

*(Better Auth creates/manages its own user/session/account/verification collections. Exact columns, FKs, `ON DELETE` rules, check constraints, defaults, grants, and policies must be audited and captured in `MIGRATION_INVENTORY.md` in Phase 0.)*

| Domain | Postgres Table(s) | MongoDB Collection | Strategy | Key Indexes / Constraints |
| --- | --- | --- | --- | --- |
| **Accounts** | `accounts` | `accounts` | Collection | `{ ownerUserId: 1 }` |
| | `profiles` | `profiles` | Collection | `{ userId: 1 }` (unique), `{ accountId: 1, accountRole: 1 }` |
| | `account_invitations` | `account_invitations` | Collection | `{ tokenHash: 1 }` (unique), `{ accountId: 1, expiresAt: 1 }` |
| | `member_presence` | `member_presence` | Collection | `{ accountId: 1, userId: 1 }` (unique), `{ accountId: 1, lastSeenAt: -1 }` |
| **CRM** | `contacts` | `contacts` | Embed `tagIds[]` + `customValues` | `{ accountId: 1, phoneNormalized: 1 }` (unique partial non-empty), `{ accountId: 1, waUserId: 1 }` (unique partial), `{ accountId: 1, tagIds: 1 }` |
| | `tags` | `tags` | Collection | `{ accountId: 1, name: 1 }` (unique) |
| | `contact_tags` | *Embedded in `contacts.tagIds`* | Eliminates join | Multikey index above |
| | `custom_fields` | `custom_fields` | Collection | `{ accountId: 1, fieldName: 1 }` (unique) |
| | `contact_custom_values` | *Embedded in `contacts.customValues`* | Eliminates join | — |
| | `contact_notes` | `contact_notes` | Collection (unbounded) | `{ accountId: 1, contactId: 1, createdAt: -1 }` |
| **Inbox** | `conversations` | `conversations` | Collection | `{ accountId: 1, contactId: 1 }` (unique), `{ accountId: 1, lastMessageAt: -1 }`, `{ accountId: 1, status: 1, lastInboundAt: 1 }` |
| | `messages` | `messages` | Collection (unbounded) | `{ conversationId: 1, createdAt: -1 }`, `{ accountId: 1, waMessageId: 1 }` (unique partial), `{ accountId: 1, status: 1, createdAt: -1 }` |
| | `message_reactions` | `message_reactions` | Separate collection | `{ messageId: 1, senderId: 1 }` (unique), `{ conversationId: 1 }` |
| | `quick_replies` | `quick_replies` | Collection | `{ accountId: 1, shortcut: 1 }` |
| **WhatsApp** | `whatsapp_config` | `whatsapp_configs` | Collection (AES-256-GCM intact) | `{ accountId: 1 }` (unique), `{ phoneNumberId: 1 }` (unique) |
| | `message_templates` | `message_templates` | Collection | `{ accountId: 1, name: 1, language: 1 }` (unique) |
| | `pending_message_statuses` | `pending_message_statuses` | Collection | `{ accountId: 1, waMessageId: 1 }` (TTL only if matching current expiry behavior) |
| **Pipelines** | `pipelines` | `pipelines` | Collection | `{ accountId: 1, isDefault: 1 }` |
| | `pipeline_stages` | `pipeline_stages` | Collection | `{ pipelineId: 1, position: 1 }` |
| | `deals` | `deals` | Collection | `{ accountId: 1, pipelineId: 1, stageId: 1 }`, `{ accountId: 1, closedAt: 1 }` |
| **Broadcasts** | `broadcasts` | `broadcasts` | Collection (with lease fields) | `{ accountId: 1, createdAt: -1 }`, `{ status: 1, deliveryLockedAt: 1 }` |
| | `broadcast_recipients` | `broadcast_recipients` | Collection (unbounded) | `{ broadcastId: 1, status: 1 }`, `{ accountId: 1, waMessageId: 1 }` (partial) |
| **Automations** | `automations` + `automation_steps` | `automations` | Embed `steps[]` (**keep step IDs stable!**) | `{ accountId: 1, triggerType: 1, isActive: 1 }` |
| | `automation_logs` | `automation_logs` | Collection (unbounded) | `{ accountId: 1, automationId: 1, createdAt: -1 }` |
| | `automation_pending_executions` | `automation_pending_executions` | Collection | `{ status: 1, runAt: 1 }`, unique partial matching migration `065` |
| **Flows** | `flows` + `flow_nodes` | `flows` | Embed `nodes[]` (**keep node IDs stable!**) | `{ accountId: 1, status: 1 }` |
| | `flow_runs` | `flow_runs` | Collection | `{ accountId: 1, status: 1, timeoutAt: 1 }`, `{ contactId: 1, status: 1 }` |
| | `flow_run_events` | `flow_run_events` | Collection (unbounded) | `{ flowRunId: 1, createdAt: 1 }` |
| **AI & RAG** | `ai_configs` | `ai_configs` | Collection (encrypted keys) | `{ accountId: 1 }` (unique) |
| | `ai_knowledge_documents` | `ai_knowledge_documents` | Collection | `{ accountId: 1, updatedAt: -1 }` |
| | `ai_knowledge_chunks` | `ai_knowledge_chunks` | Collection (`embedding: number[]`) | `{ accountId: 1, documentId: 1 }`, MongoDB Search + Vector Search (`1536`, cosine, filtered by `accountId`) |
| | `ai_usage_log` | `ai_usage_log` | Collection | `{ accountId: 1, createdAt: -1 }` |
| **Platform** | `api_keys` | `api_keys` | Collection | `{ keyHash: 1 }` (unique), `{ accountId: 1 }` |
| | `webhook_endpoints` | `webhook_endpoints` | Collection (encrypted secret) | `{ accountId: 1, isActive: 1 }` |
| | `notifications` | `notifications` | Collection (per-user access rules) | `{ accountId: 1, userId: 1, readAt: 1, createdAt: -1 }` |

> **Media metadata note:** Add `media_assets` (keyed uniquely by logical `<bucket>/<path>`, scoped by `accountId`) to store Cloudinary `public_id`, `resource_type`, `delivery_type` (`"authenticated"`), and `format` without breaking any stored `/api/media/...` URL.

---

## 7. Migration Phases

### Phase 0: Inventory
List **every** item in the codebase and save it as **`MIGRATION_INVENTORY.md`**:
- Every table, column, default, foreign key, `ON DELETE` rule, unique constraint, and check constraint
- Every trigger, Postgres RPC, RLS policy (all 76), and SQL grant (`064`, etc.)
- Every `.from(...)`, `.rpc(...)`, `.channel(...)`, and `.storage` call across `src/` and `scripts/`

**Done when:** Every single item has a planned MongoDB/app-layer replacement recorded in `MIGRATION_INVENTORY.md`.

---

### Phase 1: Foundation and Models
- Configure local MongoDB **replica set** (for transactions and Change Streams).
- Build `src/lib/db/mongoose.ts` (cached connection singleton), `withTransaction`, and an idempotent index-sync script.
- Add ESLint rule preventing Mongoose model imports outside `src/lib/db/repositories/`.
- Create all schemas and indexes:
  - Embed `contact_tags` → `contacts.tagIds`, `contact_custom_values` → `contacts.customValues`, `automation_steps` → `automations.steps`, `flow_nodes` → `flows.nodes`.
  - **Keep step and node IDs stable** because other records (`automation_pending_executions`, `automation_logs`, `flow_runs`, `flow_run_events`) reference them.
  - All other tables become their own collections; auth collections come from Better Auth.
  - Recreate **every** unique constraint (partial indexes where values can be empty/null), cascade and set-null rule (implemented explicitly in repositories/transactions), and default value.
  - Add TTL indexes **only** where expiry matches current behavior.

**Done when:** Automated tests running against a replica set cover **transaction rollback, duplicate/partial-unique enforcement, cascade/set-null behavior, and cross-account isolation**.

---

### Phase 2: Auth and Accounts
- Build `src/lib/email/mailer.ts` (Nodemailer over SMTP, [Section 4B](#4b-email-nodemailer)).
- Integrate Better Auth with the MongoDB adapter for:
  - Signup, login, email verification
  - Forgot & reset password, callback route
  - Password & email change
  - Global sign-out (revoke all sessions)
- Signup must create the personal `Account` and `Profile` atomically. **A failed signup must be safe to retry** (no orphaned user/account/profile left behind).
- Rewrite:
  - [`src/middleware.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/middleware.ts)
  - [`src/lib/auth/account.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/auth/account.ts) (`getCurrentAccount`, `requireRole`)
  - [`src/lib/auth/session-user.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/auth/session-user.ts)
  - [`src/hooks/use-auth.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/hooks/use-auth.tsx)
  - All `/api/account/*` and `/api/invitations/*` routes (leave, remove, role change, ownership transfer, peek, redeem)

**Done when:** Tests cover **signup (including retry safety), invite peek/redeem, role change, leave account, member removal, and ownership transfer**.

---

### Phase 3: Features
For **each feature group below**, move **server code, browser queries (via API routes), RPCs, and triggers together** — in order:

1. **Contacts, tags, custom fields, notes, pipelines, deals**
2. **WhatsApp config, templates, conversations, messages, reactions, quick replies, webhook, send**
3. **Broadcasts**
4. **Automations, flows, cron routes**
5. **AI config, knowledge, auto-reply, usage**
6. **Dashboard, notifications, API keys, `/api/v1`, outbound webhooks, health, `scripts/reencrypt-secrets.mts`**

*(The 5 duplicated `supabaseAdmin()` singletons are eliminated naturally as each feature moves to repositories.)*

#### Required Replacement Behavior

| Current (Supabase/Postgres) | Required MongoDB + Mongoose Replacement |
| --- | --- |
| Inbound bump (`bump_conversation_on_inbound`), AI reply slot (`claim_ai_reply_slot`) | **Single atomic conditional update** (`findOneAndUpdate`); preserve **all** current conditions. |
| Broadcast creation (`create_broadcast_with_recipients`), ownership transfer, member changes, invite redemption | **Transaction** (`withTransaction`) with guarded updates. |
| Broadcast delivery lease (`acquire_*`, `renew_*`, `in_flight`) | **Atomic claim and renew** with lock token and stale timeout. |
| Recipient count trigger (`broadcast_recipient_aggregate_trigger`) | Status change and counter update in **one transaction**, **safe on repeated webhooks** (idempotent transition check). |
| `replace_flow_graph` | **One atomic update** of the embedded `flow.nodes`; preserve version or active-run checks. |
| Dashboard RPC (`dashboard_overview`) | **Timezone-aware aggregation pipeline** (`$dateTrunc` with `timezone`, `$facet`, etc.). |
| Tag filter (`filter_contacts_by_tags`) | **`$all` on `contacts.tagIds`**; **escape any user text** used in a `$regex`. |
| Full-text & vector search (`match_ai_knowledge_fts`, `match_ai_knowledge_semantic`) | **`$search` and `$vectorSearch`** filtered by `accountId`; **keep lexical fallback** when no embeddings key is configured. |
| Pending message statuses (`pending_message_statuses`) | **Same buffering and replay behavior** when status webhooks arrive before message commit. |

> **Idempotency rule:** Webhooks and cron jobs can repeat or run concurrently — **every write in those paths must be idempotent**.

**Done when:** Each of the 6 feature groups has tests, **including concurrent request tests** (race conditions for inbound bump, AI cap, broadcast lease/status transitions, invite double-redeem, etc.).

---

### Phase 4: Realtime and Storage
- **Realtime (SSE):**
  - Build an authenticated SSE endpoint filtered by `accountId`, and **additionally by `userId` for `notifications`**.
  - **Publish only after the database write commits** (never before transaction commit).
  - Use Redis pub/sub if deploying >1 app instance.
  - Replace all **7 subscriptions**:
    - `src/hooks/use-realtime.ts`
    - `src/hooks/use-presence.ts`
    - `src/hooks/use-total-unread.ts`
    - `src/hooks/use-unread-notifications.ts`
    - `src/hooks/use-browser-notifications.ts`
    - `src/components/inbox/message-thread.tsx` (reactions)
    - `src/app/(dashboard)/notifications/page.tsx`
  - Keep **resync on reconnect / tab visibility**.
- **Storage (Cloudinary — [Section 4A](#4a-storage-cloudinary)):**
  - Move `avatars`, `flow-media`, and `chat-media` uploads, **inbound media mirroring**, and expiring signed URLs (`private_download_url`) to `src/lib/storage/cloudinary.ts`.
  - Keep `/api/media/[bucket]/[...path]` authorization, cookie + API key support, and TTLs (15 min UI, 24 h Meta).
  - Enforce current **size and MIME type limits server-side**.

**Done when:** An inbound message **and its media** appear in the inbox without refresh, and **another account receives nothing**.

---

### Phase 5: Cleanup
- Remove `@supabase/supabase-js`, `@supabase/ssr`, `src/lib/supabase/*`, and all Supabase env vars. *(Ask before deleting `supabase/`.)*
- Update `.env.example`, [`docker-compose.yml`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/docker-compose.yml) (local MongoDB replica set + mail catcher), [`next.config.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/next.config.ts) CSP headers, and `README.md`.
- Run `npm run typecheck`, `npm run lint`, `npm run test`, and `npm run build`.
- Smoke test end-to-end: **signup, inbox, webhook, broadcasts, automations, flows, AI, public API (`/api/v1`), and `mcp-server/`**.

**Done when:** All checks and smoke tests pass, and **no runtime code imports Supabase**.

---

## 8. Final Report Checklist (Deliver at End of Phase 5)

- Summary of what changed (architecture, models, API routes, storage, realtime, auth, email)
- Exact test, typecheck, lint, and build results (passed / failed / skipped)
- Anything **unverified** (e.g., live Meta media fetch on production URLs, multi-instance Redis pub/sub, production PDF delivery)
- Complete list of **new environment variables** (`MONGODB_URI`, Better Auth vars, `CLOUDINARY_*`, `SMTP_*`, `EMAIL_FROM`, optional `REDIS_URL`)
- Manual steps remaining:
  - Production MongoDB replica set / Atlas hosting & Search/Vector indexes (`mongot` if self-hosted)
  - Backups and **tested restore procedure**
  - SMTP/email service setup + SPF/DKIM/DMARC
  - Cloudinary plan/size limit decision & PDF delivery setting
  - Meta webhook URL & verification setup
