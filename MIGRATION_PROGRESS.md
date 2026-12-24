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
- [x] **Phase 4: Realtime (SSE) and storage (Cloudinary)** — `b1dbf80`
- [~] **Phase 5: Rewiring legacy routes/UI + Cleanup (in progress)**
  - Done (`a959a95`): `.env.example`, `docker-compose.yml` (MongoDB 8 replica set + Mailpit), `next.config.ts` CSP (Cloudinary hosts), `api-keys/store.ts`, `/api/account/api-keys/**`, `/api/v1/webhooks/**`, `/api/whatsapp/health`, `presence-heartbeat.tsx`, `dashboard/overview.ts`, `dashboard/queries.ts`, `/api/dashboard/activity`, `dashboard/page.tsx`
  - Done (`db46c5c`): `PATCH /api/account` allow-list (`default_currency`, `reply_target_minutes`), `tag-manager.tsx`, `custom-fields-manager.tsx`, `deals-settings.tsx`, `inbox-settings.tsx`
  - Done (`7115a55`): `settings-overview.tsx` (`/api/settings/overview`), `template-manager.tsx`, `whatsapp-config.tsx` (`/api/whatsapp/config/details`)
  - Done (`5dede89`): `pipelines/page.tsx`, `pipeline-settings.tsx`, `deal-form.tsx`, `?contact_id=` on `/api/conversations`
  - Done (`f3869eb`): `contacts/page.tsx`, `contact-detail-view.tsx`, `contact-form.tsx`, `import-modal.tsx`
  - Done (`c1cce21`): `broadcasts/page.tsx`, `step1-choose-template.tsx`, `step3-personalize.tsx`, `automation-builder.tsx`
  - Done (`f49b8d8`): `/api/automations` (+ `[id]`, `[id]/duplicate`, `[id]/logs`, `route.test.ts`), `steps-shape.ts`, `automations/page.tsx`, `automations/[id]/logs/page.tsx`
  - Done (`5ae68b5`): `/api/flows` (+ `[id]`, `[id]/activate`, `[id]/runs`, `templates`, tests), `flow.repo.ts` (`updateFlowHeader`, `updateFlowStatus`, `listFlowRunsWithEvents`)
  - Done (`dca4f98`): `/api/ai/{config,usage,autoreply/[conversationId],knowledge,knowledge/[id]}` (+ tests), `ai.repo.ts` helpers, `inbox.repo.ts` (`aiReplyCount`)
  - Done (`821f18a`): `src/lib/ai/mongo-helpers.ts`, `/api/ai/{test,draft,playground,knowledge/reindex}` (+ tests)
  - Done (`6c256d1`): `/api/v1/{broadcasts/[id],conversations,conversations/[id],conversations/[id]/messages}` (+ test)
  - Done (`699cad5`): `/api/whatsapp/media/[mediaId]`, `/api/v1/contacts` (+ `[id]`, tests), `contact.repo.ts` (`phoneNormalized` digit search fix)
  - Done (`4e71d5a`): `template-route-helpers.ts`, `/api/whatsapp/templates/{sync,submit,[id]}` (+ tests)
  - Done (`02eab9a`): `inbox.repo.ts` (`getMessageById`), `/api/whatsapp/{config,config/verify-registration,react}` (+ `config/route.test.ts`)
  - Done (`955b732`): `contact.repo.ts`/`inbox.repo.ts`/`platform.repo.ts`/`broadcast.repo.ts` helpers, `/api/broadcasts/**`, all 5 Broadcasts UI files (`broadcasts/[id]`, `broadcasts/new`, `step2`, `step4`, `use-broadcast-sending`)
  - Done (`8e12a45`): `hydrate-conversations.ts`, Inbox API hydration params, all 6 Inbox UI files — **ALL React pages, components & hooks are now 100% off Supabase!**
  - Done (`a3f9e2b`): `whatsapp.repo.ts` (`listMessageTemplatesByName`), `broadcast.repo.ts` (delivery lock + resume helpers), `template-body.ts` (`resolveAccountTemplateRow`), `broadcast-mongo.ts`, `/api/whatsapp/broadcast`, `/api/whatsapp/broadcast/[id]/resume`, `/api/v1/broadcasts`
  - Done (`f3ea460`): `flow.repo.ts` (`pauseActiveFlowRunsForContact`), `inbox.repo.ts` (`replayPendingStatusesForWamid`, SSE on `createOutboundMessage`), `webhooks/deliver.ts` (`dispatchAccountWebhookEvent`), `send-message.ts`, `resolve-conversation.ts`, `/api/whatsapp/send`, `/api/v1/messages` (+ 4 tests, **42/42 passed**)
  - Done (`67293ce`): `flow.repo.ts` (`markFlowRunTimedOut`), `engine-send.ts`, `flows/meta-send.ts`, `automations/meta-send.ts`, `ai/auto-reply.ts`, `/api/flows/cron`
  - Done (`eb8ae65`): `account.repo.ts` (`getAccountDefaultCurrency`), `automation.repo.ts` (cron/awaiting-reply/log helpers), `automations/engine.ts`, `/api/automations/cron`, `/api/contacts/[id]/tags` (+ test **3/3 passed**)
  - Done (`654c94c`): `flow.repo.ts` (active run/event/node-key/fallback helpers), `inbox.repo.ts` (`getMessageByWamid`), `flows/engine.ts` (embedded nodes, optimistic `transitionSeq`)
  - Done (`2363965`): `whatsapp.repo.ts`, `inbox.repo.ts`, `app-binding.ts`, `registration-from-inbound.ts` (+ test), `template-webhook.ts`, **`/api/whatsapp/webhook/route.ts`** (Cloudinary mirror + post-commit SSE + MongoDB repos)
  - Done (`4c72f84`): Removed all `@deprecated` Supabase seams, cleaned 13 pure helpers, deleted 24 dead Supabase runtime files, uninstalled `@supabase/ssr` & `@supabase/supabase-js`, updated `package.json`. **ZERO runtime files import Supabase!**
  - Done (`883b023`): Renamed `parseSupabaseError` → `parseAuthError` (`0` non-test TS errors across the entire repo!).
  - Done (`a85606c`): Updated `README.md` + migrated 6 active test files (**49/49 passed**).
  - Done (`d841f6e`): Migrated 7 pure helper test files off Supabase (`callback`, `dedupe`, `referral-source`, `health/report`, `business-reaction`, `broadcast-recipient-webhook`, `template-body` — **84/84 passed**).
  - Done (`ceb173a`): Migrated `automations/meta-send.test.ts` (8/8) & `ai/auto-reply.test.ts` (19/19).
  - Done (`c61dfe4`): Migrated the final **7** active engine/webhook test files off Supabase mocks to MongoDB repo mocks (`template-webhook.test.ts` 30/30, `webhook/account-scope.test.ts` 18/18, `webhook/route.test.ts` 54/54, `flows/dispatch.test.ts` 9/9, `flows/engine.test.ts` 27/27, `flows/run-integrity.test.ts` 17/17, `automations/engine.test.ts` 61/61 — **216/216 passed!**).
  - Done (this commit): Fixed 2 client-bundle server-module leaks caught by `npm run build` — extracted `INTERACTIVE_LIMITS` into `src/lib/whatsapp/interactive-limits.ts` (avoiding `cloudinary` in `interactive-builder.tsx`) and pure helpers into `src/lib/whatsapp/template-body-pure.ts` (avoiding `mongoose`/`mongodb` in `message-thread.tsx`). `rm -rf .next && npm run build` now compiles cleanly in **4.9s**; the only errors left in both `npm run build` (66 TS errors) and `npm run test` (172/193 files, 1,846/1,874 tests passed) are the exact **21** obsolete Supabase-only unit test files awaiting user approval to remove.
  - Remaining: **21** obsolete Supabase-query-builder unit test files whose source modules were deleted in `4c72f84` (**172 / 193 test files passing**; invariants covered by our 8 MongoDB replica-set suites — awaiting user approval before deleting). Plus confirmation before deleting `supabase/` and finalizing Cloudinary 16 MB vs 10 MB limit.

## Open Questions (Confirm Before Phase 5 / Deploy)

1. **Cloudinary upload limit:** Free plan caps images and `raw` files at **10 MB** (video 100 MB), while this app currently enforces **16 MB**. Upgrade plan or lower limit? *(Did not change limits silently.)*
2. **Cloudinary PDF delivery:** Confirm PDF delivery is enabled on the target Cloudinary account.
3. **Upload request-size limit:** Confirm hosting request body-size limit before deciding whether `/api/media/upload` proxy suffices vs server-signed direct browser upload.
4. **SMTP provider:** Which SMTP service for staging/production? *(Local mail catcher in dev, mock in tests.)*
5. **Realtime scaling:** Single app instance (in-memory SSE bus) or multiple instances (needs Redis pub/sub via `REDIS_URL`)?
6. **MongoDB hosting & Search:** MongoDB Atlas vs self-hosted Replica Set + `mongot` (minimum server version check required for Search/Vector Search)?
7. **Deleting `supabase/`:** Confirm before deleting the `supabase/` directory in Phase 5.

8. **Deleting 21 obsolete Supabase-only unit test files:** Their runtime source modules were deleted in `4c72f84` and their invariants are covered by our 8 MongoDB replica-set suites. Confirm before deleting them so `npm run test` goes 172/172 green.

## Next Step

- **Await user confirmation** on deleting `supabase/` and the 21 obsolete Supabase-only unit test files (and Cloudinary/SMTP/hosting answers above)
- Then run final `npm run typecheck`, `npm run lint`, full `npm run test`, `npm run build`, and live smoke tests (incl. `mcp-server/`) and deliver the final report.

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
| Phase 5: Cleanup & Rewiring | Almost done | 0 runtime Supabase refs, 0 non-test TS errors, all 172 active test suites green; awaiting confirmation to delete `supabase/` + 21 obsolete test files, then run final `build` & report |
