# Supabase Usage Report — wacrm

This document maps **everywhere** Supabase is used across the `wacrm` codebase — **what** it is used for, **why** it is designed that way, and **which files** implement each integration.

> **Note:** This report is based on direct inspection of `src/`, `scripts/`, `mcp-server/`, `supabase/migrations/` (`001`–`070`), `next.config.ts`, and `.env.example`.

---

## 1. Executive Summary

`wacrm` uses Supabase as its **entire backend data, auth, storage, and realtime platform** — there is no separate database server, ORM, Redis queue, or object store.

| Supabase Pillar | How `wacrm` Uses It | Scale in Repo |
| --- | --- | --- |
| **Auth** | Email/password sign-in, signup, email verification, password reset, global sign-out, SSR cookie session refresh | 1 middleware + callback route + auth pages + profile/session cards |
| **Postgres + RLS** | Multi-tenant account-scoped relational DB, full-text search, optional `pgvector` semantic RAG, triggers, atomic leases | **37 tables**, **68 migration files** (numbered `001`–`070`, skipping `050` & `056`), **2 extensions** (`uuid-ossp`, `vector`) |
| **RPC Functions** | Atomic writes, role/membership management, dashboard aggregation, hybrid RAG search, delivery leases, webhook counters | **22 app-called RPCs** + internal trigger/maintenance functions |
| **Storage** | Private file storage for profile avatars, flow builder media, outbound chat attachments, and mirrored inbound WhatsApp media | **3 private buckets** (`avatars`, `flow-media`, `chat-media`) behind a signed-URL proxy |
| **Realtime** | Live inbox messages, conversations, emoji reactions, unread badges, browser notifications, team presence | **6 published tables**, **7 subscription sites** |

### High-Level Architecture

```mermaid
flowchart LR
  subgraph Client["Browser (React 19)"]
    UI["Dashboard / Inbox / Settings"]
    BC["lib/supabase/client.ts<br/>(Singleton Anon Key)"]
    RT["Realtime Channels<br/>(postgres_changes)"]
    UI --> BC
    UI --> RT
  end

  subgraph Next["Next.js 16 Server"]
    MW["src/middleware.ts<br/>(Cookie refresh + route guards)"]
    SC["lib/supabase/server.ts<br/>(SSR Anon Key + User Cookies)"]
    ADMIN["Service-Role Clients<br/>(SUPABASE_SERVICE_ROLE_KEY)"]
    MEDIA["/api/media/[bucket]/[...path]<br/>(Signed URL proxy)"]
    WH["/api/whatsapp/webhook"]
    V1["/api/v1/* (API Key Auth)"]
    CRON["/api/automations/cron<br/>/api/flows/cron"]
  end

  subgraph Supa["Supabase Project"]
    AUTH["Auth (GoTrue)"]
    PG["Postgres + RLS + RPCs<br/>+ pgvector + FTS"]
    ST["Storage (3 private buckets)"]
    RTS["Realtime Publication"]
  end

  MCP["mcp-server/"] -->|"Bearer API key (no direct DB)"| V1
  META["Meta Cloud API"] -->|"HMAC webhook"| WH

  BC --> AUTH
  BC --> PG
  BC --> ST
  RT --> RTS
  MW --> AUTH
  SC --> AUTH
  SC --> PG
  ADMIN --> PG
  ADMIN --> ST
  MEDIA --> ADMIN
  WH --> ADMIN
  V1 --> ADMIN
  CRON --> ADMIN
```

---

## 2. Environment Variables & Security Headers

Defined in [`.env.example`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/.env.example):

| Variable | Visibility | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Public (browser + server) | Base URL of the Supabase project (`https://<ref>.supabase.co`). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public (browser + server) | Anonymous API key used for Auth and RLS-scoped client/SSR queries. |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server-only secret** | Bypasses RLS. Used only in trusted server contexts where no user session exists (webhooks, automation/flow/AI engines, public API key auth, cron jobs, media signing, cross-account uniqueness checks, secret rotation CLI). |

In [`next.config.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/next.config.ts#L50-L60), the `Content-Security-Policy-Report-Only` header explicitly permits:
- `media-src 'self' blob: https://*.supabase.co` — allows audio/video previews served from Supabase Storage.
- `connect-src 'self' https://*.supabase.co wss://*.supabase.co` — allows Supabase REST/Auth (`https`) and Realtime WebSockets (`wss`).

---

## 3. Supabase Client Architecture

### A. User-Scoped Clients (Anon Key + Enforced RLS)

| File | Factory | Where Used | Why |
| --- | --- | --- | --- |
| [`src/lib/supabase/client.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/supabase/client.ts) | `createClient()` (`createBrowserClient`) | Client components, hooks (`use-auth`, `use-realtime`, `use-presence`, `use-total-unread`, `use-unread-notifications`, `use-browser-notifications`, `use-broadcast-sending`), upload helper | **Module-level singleton.** Prevents creating multiple browser clients, which causes Supabase auth-lock contention (`"Lock was released because another request stole it"`) and intermittent fetch errors. |
| [`src/lib/supabase/server.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/supabase/server.ts) | `createClient()` (`createServerClient`) | Server Components, API routes (via `getCurrentAccount()` / `requireRole()`), `/auth/callback`, `/api/invitations/*` | Reads/writes Next.js `cookies()` so queries execute under the caller's `auth.uid()` and Postgres RLS policies. |
| [`src/middleware.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/middleware.ts) | Inline `createServerClient` | Runs on all non-static routes | Refreshes expired access tokens on every request via `supabase.auth.getUser()`, propagates rotated cookies onto redirects/JSON responses (fixes issue #288), redirects unauthenticated users away from protected dashboard paths, and returns `401` for unauthenticated `/api/whatsapp/*` calls (excluding `/webhook`). |
| [`src/lib/supabase/paged-query.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/supabase/paged-query.ts) | Helpers (`fetchAllPages`, `fetchPagesUpTo`, `fetchAllInChunks`, `chunk`) | Large reads across contacts/broadcasts/etc. | Works around PostgREST's default 1,000-row cap (`PAGE_SIZE = 1000`) and chunks `.in(...)` filters (`IN_CHUNK_SIZE = 100`) to avoid oversized URL query strings. |

### B. Service-Role Clients (`SUPABASE_SERVICE_ROLE_KEY`, Bypasses RLS)

Because background jobs, webhooks, and machine-to-machine API calls have **no `auth.uid()`**, the app uses lazy-initialized service-role singletons — **always scoping queries manually by `account_id`**:

| Location | Primary Consumers | Why Service Role Is Needed |
| --- | --- | --- |
| [`src/lib/ai/admin-client.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/ai/admin-client.ts) | `src/lib/ai/auto-reply.ts`, `src/app/api/ai/draft/route.ts` | Inbound auto-reply runs from the Meta webhook (no session). Draft route logs AI token usage server-side. |
| [`src/lib/automations/admin-client.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/automations/admin-client.ts) | `src/lib/automations/engine.ts`, `meta-send.ts`, `steps-tree.ts`, `/api/automations/**`, `/api/quick-replies/**` | Automations execute from webhooks and `/api/automations/cron` without a user session; CRUD routes use admin client after checking account role via `requireRole` / `getUser()`. |
| [`src/lib/flows/admin-client.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/flows/admin-client.ts) | `src/lib/flows/engine.ts`, `meta-send.ts`, `/api/flows/**`, `/api/health`, `/api/v1/*` (via `api-context.ts`), `api-keys/store.ts`, `media-access.ts`, `/api/whatsapp/broadcast/[id]/resume`, `send-message.ts` | Shared admin client for flows, cron timeout sweeps, DB health probes, public API key lookup & scoped execution, signed storage URLs, and broadcast resume leases. |
| [`src/app/api/whatsapp/config/route.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/api/whatsapp/config/route.ts#L40) | Inline `supabaseAdmin()` | RLS hides other accounts' rows; service role is required to detect whether a `phone_number_id` is already claimed by another account and to write config safely. |
| [`src/app/api/whatsapp/webhook/route.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/api/whatsapp/webhook/route.ts#L51) | Inline `supabaseAdmin()` | Inbound Meta webhook POSTs are authenticated by HMAC-SHA256 signature, not a Supabase user cookie. |
| [`scripts/reencrypt-secrets.mts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/scripts/reencrypt-secrets.mts#L23) | CLI script (`npm run secrets:reencrypt`) | Standalone client (`persistSession: false, autoRefreshToken: false`) that re-encrypts `whatsapp_config` (`access_token`, `verify_token`), `ai_configs` (`api_key`, `embeddings_api_key`), and `webhook_endpoints` (`secret`) across all accounts during key rotation. |

> **Refactoring note:** There are currently **5 separate `supabaseAdmin()` singletons** in `src/` with identical setup logic (3 under `src/lib/*/admin-client.ts` plus 2 inline). They could be consolidated into a single `src/lib/supabase/admin.ts`.

---

## 4. Authentication, Sessions & Multi-Tenancy

### Auth Flows
| Flow | File(s) | Supabase Call(s) | Why |
| --- | --- | --- | --- |
| **Sign in** | [`src/app/(auth)/login/page.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/(auth)/login/page.tsx) | `auth.signInWithPassword` | Authenticates user and sets SSR session cookies. |
| **Sign up** | [`src/app/(auth)/signup/page.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/(auth)/signup/page.tsx) | `auth.signUp` | Creates `auth.users` row; DB trigger `handle_new_user` creates personal `accounts` + `profiles` (`owner`). |
| **Forgot / Reset password** | [`forgot-password/page.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/(auth)/forgot-password/page.tsx), [`reset-password/page.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/(auth)/reset-password/page.tsx) | `auth.resetPasswordForEmail`, `auth.getUser`, `auth.updateUser` | Sends recovery email pointing to `/auth/callback`, verifies recovery session, updates password. |
| **Email callback (PKCE / OTP)** | [`src/app/auth/callback/route.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/auth/callback/route.ts) | `auth.exchangeCodeForSession` / `auth.verifyOtp` | Exchanges email confirmation, password reset, invite, or magic-link tokens into SSR session cookies and redirects safely to `next`. |
| **Change password / email** | [`password-form.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/components/settings/password-form.tsx), [`profile-form.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/components/settings/profile-form.tsx) | `auth.signInWithPassword` (re-verify), `auth.updateUser` | Re-authenticates before changing password; supports email change. |
| **Sign out / Global sign-out** | [`use-auth.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/hooks/use-auth.tsx), [`sessions-card.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/components/settings/sessions-card.tsx), [`join/[token]/page.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/join/[token]/page.tsx) | `auth.signOut()` / `auth.signOut({ scope: 'global' })` | Ends local session or revokes all active sessions across devices. |
| **Client auth state** | [`src/hooks/use-auth.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/hooks/use-auth.tsx) | `auth.getSession`, `auth.onAuthStateChange` | Loads user + `profiles` + `accounts` (via separate point lookups to avoid stale PostgREST FK-embed errors, issue #294) with retry logic. |

### Server-Side Authorization Helpers
- **[`src/lib/auth/account.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/auth/account.ts)** — `getCurrentAccount()` & `requireRole(minRole)`: verifies session via `supabase.auth.getUser()`, loads `profiles` (`account_id`, `account_role`) and `accounts` (`id`, `name`), enforces role hierarchy (`viewer < agent < admin < owner`).
- **[`src/lib/auth/session-user.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/auth/session-user.ts)** — lightweight session user + `account_id` lookup for routes that don't need full account metadata.
- **[`src/lib/auth/api-context.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/auth/api-context.ts)** — `requireApiKey(request, scope)`: machine-to-machine auth for `/api/v1/*`. Hashes the `Bearer wacrm_live_…` key, looks it up in `api_keys` via service role, checks rate limits & scopes, bumps `last_used_at`, and returns an `accountId`-scoped context.

### Multi-Tenancy & Row-Level Security (RLS)
- **Migration [`017_account_sharing.sql`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/supabase/migrations/017_account_sharing.sql)** introduced account-scoped tenancy across all CRM tables with **76 RLS policies** driven by the `SECURITY DEFINER` helper `is_account_member(account_id, min_role)`.
- **Privilege protection triggers**:
  - `enforce_profile_privilege_columns` (`034`, `055`) prevents users from self-escalating `account_id`, `account_role`, or `role`.
  - `enforce_account_identity_columns` (`047`) locks immutable account ownership/identity columns.
  - `enforce_conversation_assignee_membership` (`055`) ensures assigned agents belong to the conversation's account.
  - `enforce_deal_pipeline_account` (`068`) ensures a deal's pipeline belongs to the same account.
- **Explicit API grants ([`064_explicit_api_grants.sql`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/supabase/migrations/064_explicit_api_grants.sql))**:
  - Grants `SELECT, INSERT, UPDATE, DELETE` on `public` tables to `authenticated` (gated by RLS) and `ALL` to `service_role`.
  - Restricts `notifications` so `authenticated` users can only `UPDATE (read_at)`.
  - Revokes **all** direct access on `pending_message_statuses` from `anon` and `authenticated` (internal webhook buffer only).

---

## 5. Database Schema (37 Tables Across 68 Migrations)

Migrations live in [`supabase/migrations/`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/supabase/migrations) (`001` through `070`; note numbers `050` and `056` are absent).

**Postgres Extensions:**
- `uuid-ossp` ([`001_initial_schema.sql`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/supabase/migrations/001_initial_schema.sql))
- `vector` / `pgvector` ([`030_ai_knowledge.sql`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/supabase/migrations/030_ai_knowledge.sql)) — optional 1536-dim cosine similarity HNSW index for AI knowledge base retrieval (falls back cleanly to Postgres `'simple'` full-text search `tsvector` + GIN index when no embeddings key is configured).

| Domain | Table | Purpose | Key Migration(s) |
| --- | --- | --- | --- |
| **Auth & Accounts (4)** | `profiles` | App user profile (`full_name`, `email`, `avatar_url`, `beta_features`, `account_id`, `account_role`) | `001`, `011`, `017`, `034`, `055` |
| | `accounts` | Tenant workspace (`name`, `owner_user_id`, `default_currency`, `reply_target_minutes`) | `017`, `021`, `047`, `059` |
| | `account_invitations` | Hashed invite tokens for team onboarding | `017`, `019`, `047` |
| | `member_presence` | Online/away heartbeat state per team member | `024` |
| **CRM / Contacts (6)** | `contacts` | Customer directory (phone dedup, business-scoped user ID, referral source) | `001`, `004`, `022`, `040`, `063` |
| | `tags` | Account-scoped contact labels & colors | `001`, `017` |
| | `contact_tags` | Many-to-many join between contacts and tags | `001` |
| | `custom_fields` | Account-defined custom contact field definitions | `001` |
| | `contact_custom_values` | Per-contact values for custom fields | `001` |
| | `contact_notes` | Internal CRM notes on a contact | `001` |
| **Inbox & Messaging (4)** | `conversations` | Thread per contact (status, assignee, unread count, `last_inbound_at`, `last_reply_at`, `closed_at`, AI auto-reply state) | `001`, `029`, `036`, `055`, `059` |
| | `messages` | Inbound/outbound messages, media URLs, status, failure/unsupported reasons, interactive payloads | `001`, `009`, `035`, `042`, `060`, `066` |
| | `message_reactions` | WhatsApp emoji reactions on messages | `009` |
| | `quick_replies` | Saved canned/interactive replies for agents | `035` |
| **WhatsApp Integration (3)** | `whatsapp_config` | Encrypted Meta Cloud API credentials (`access_token`, `verify_token`), `phone_number_id`, WABA registration & app-secret binding | `001`, `013`, `015`, `067`, `070` |
| | `message_templates` | Meta-synced message templates & approval state | `001`, `014`, `057` |
| | `pending_message_statuses` | Buffer for status webhooks arriving before the outbound message row is committed (`service_role` only) | `054`, `064` |
| **Sales Pipelines (3)** | `pipelines` | Sales pipeline definitions | `001`, `002` |
| | `pipeline_stages` | Ordered Kanban columns per pipeline | `001`, `002` |
| | `deals` | Opportunities linked to contacts/conversations (`closed_at` tracked via trigger) | `001`, `059`, `068` |
| **Broadcasts (2)** | `broadcasts` | Bulk template campaigns, aggregate counters, delivery lease columns | `001`, `005`, `038`, `049`, `058` |
| | `broadcast_recipients` | Per-recipient state, `wamid`, template params, reply flag | `001`, `003`, `005`, `038` |
| **Automations (4)** | `automations` | Rule definitions, triggers, execution counters | `006`, `007` |
| | `automation_steps` | Tree/list of actions, conditions, and waits | `006` |
| | `automation_logs` | Per-execution audit log | `006` |
| | `automation_pending_executions` | Parked wait-for-delay / wait-for-reply executions drained by cron or inbound reply | `006`, `045`, `051`, `065` |
| **Flows (4)** | `flows` | Visual conversation flow definitions & status | `010`, `012` |
| | `flow_nodes` | Node graph JSON configs (including `media_url` normalized by trigger) | `010`, `052`, `058`, `069` |
| | `flow_runs` | Active/completed flow sessions per contact with timeout state | `010`, `052` |
| | `flow_run_events` | Step-by-step execution trace for debugging/analytics | `010` |
| **AI Assistant & RAG (4)** | `ai_configs` | Per-account encrypted OpenAI/Anthropic/compatible API key & optional embeddings key, auto-reply caps | `029`, `030`, `033`, `046`, `053` |
| | `ai_knowledge_documents` | User-submitted FAQ/policy/product documents | `030`, `032` |
| | `ai_knowledge_chunks` | Retrieval chunks with generated `fts` tsvector + optional `vector(1536)` embedding | `030`, `032` |
| | `ai_usage_log` | Per-call model/token usage tracking | `033` |
| **Platform / Developer (3)** | `api_keys` | Hashed public API keys (`wacrm_live_…`), scopes, revocation, `last_used_at` | `026` |
| | `webhook_endpoints` | Customer outbound webhook URLs, encrypted signing secrets, failure counts | `028` |
| | `notifications` | In-app notifications (e.g., conversation assigned) | `027`, `055`, `064` |

---

## 6. Postgres RPC Functions

### Application-Invoked RPCs (`.rpc(...)`)

| RPC Name | Called From | Why It's an RPC (Instead of Plain Query) |
| --- | --- | --- |
| `dashboard_overview` | [`src/lib/dashboard/overview.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/dashboard/overview.ts#L181) | Aggregates KPIs, response times, daily series, and pipeline stats in one timezone-aware SQL query. |
| `filter_contacts_by_tags` | [`src/app/(dashboard)/contacts/page.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/(dashboard)/contacts/page.tsx#L153) | Performs multi-tag AND filtering + phone country filtering efficiently in SQL (`025`, `062`). |
| `leave_account` | [`src/app/api/account/leave/route.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/api/account/leave/route.ts#L30) | Atomically detaches member into a fresh personal account (`061`). |
| `remove_account_member` | [`src/app/api/account/members/[userId]/route.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/api/account/members/[userId]/route.ts#L115) | Validates role rules and detaches member atomically (`018`, `047`, `055`, `061`). |
| `set_member_role` | [`src/app/api/account/members/[userId]/route.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/api/account/members/[userId]/route.ts#L87) | Prevents unauthorized or self role escalation while keeping RLS locked down (`018`, `047`). |
| `transfer_account_ownership` | [`src/app/api/account/transfer-ownership/route.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/api/account/transfer-ownership/route.ts#L87) | Atomically swaps owner and previous owner's role in one transaction (`018`, `047`). |
| `peek_invitation` | [`src/app/api/invitations/[token]/peek/route.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/api/invitations/[token]/peek/route.ts#L54) | Lets unauthenticated invitees preview account name/role by token without exposing `account_invitations`. |
| `redeem_invitation` | [`src/app/api/invitations/[token]/redeem/route.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/api/invitations/[token]/redeem/route.ts#L80) | Atomically validates token, checks expiry/redemption, and moves user into the target account. |
| `touch_presence` | [`src/components/presence/presence-heartbeat.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/components/presence/presence-heartbeat.tsx#L59) | Upserts the caller's heartbeat timestamp in `member_presence`. |
| `bump_conversation_on_inbound` | [`src/app/api/whatsapp/webhook/route.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/api/whatsapp/webhook/route.ts#L813) | Avoids lost-update races when two inbound messages arrive simultaneously (increments `unread_count` + updates preview atomically, issue #369). |
| `create_broadcast_with_recipients` | [`src/lib/whatsapp/broadcast-core.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/whatsapp/broadcast-core.ts#L209) | Creates the broadcast parent row and all recipient rows in one transaction so failures never leave orphan campaigns (issue #370). |
| `acquire_broadcast_delivery_lease` / `renew_broadcast_delivery_lease` / `broadcast_delivery_in_flight` | [`src/lib/whatsapp/broadcast-delivery-lease.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/whatsapp/broadcast-delivery-lease.ts) | Distributed DB-backed lease (30-min stale timeout) preventing two concurrent workers from double-sending a broadcast (`058`). |
| `increment_automation_execution_count` | [`src/lib/automations/engine.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/automations/engine.ts#L470) | Atomic counter increment (`007`). |
| `increment_flow_execution_count` | [`src/lib/flows/engine.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/flows/engine.ts#L1306) | Atomic counter increment (`012`). |
| `replace_flow_graph` | [`src/app/api/flows/[id]/route.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/api/flows/[id]/route.ts#L152) | Replaces a flow's node graph atomically (`058`; supersedes `replace_flow_nodes` from `052`). |
| `list_timed_out_flow_runs` | [`src/app/api/flows/cron/route.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/api/flows/cron/route.ts#L62) | Queries stalled/timed-out flow runs for cron timeout handling (`058`). |
| `claim_ai_reply_slot` | [`src/lib/ai/auto-reply.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/ai/auto-reply.ts#L199) | Atomically checks and consumes the per-conversation AI auto-reply cap so concurrent inbound messages can't exceed it (`029`, `031`, `053`). |
| `match_ai_knowledge_fts` | [`src/lib/ai/knowledge.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/ai/knowledge.ts#L138) | Full-text lexical ranking (`ts_rank`) scoped to `account_id` (`030`, `032`, `053`). |
| `match_ai_knowledge_semantic` | [`src/lib/ai/knowledge.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/ai/knowledge.ts#L121) | `pgvector` cosine-similarity search scoped to `account_id` (`030`, `032`). |
| `record_webhook_failure` | [`src/lib/webhooks/deliver.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/webhooks/deliver.ts#L152) | Atomically increments outbound webhook failure counters and records errors (`028`). |

### Key Database Triggers & Internal Functions
- `handle_new_user()` (`001`, `017`) — creates `accounts` + `profiles` on `auth.users` `INSERT`.
- `update_updated_at_column()` (`001`), `update_ai_configs_updated_at()` (`029`), `update_ai_knowledge_documents_updated_at()` (`030`) — timestamp maintenance.
- `broadcast_recipient_aggregate_trigger()` / `_bcast_bump()` / `_bcast_cols_for_status()` / `recompute_broadcast_counts()` (`003`, `005`) — incremental broadcast sent/delivered/read/failed counters.
- `notify_conversation_assigned()` (`027`, `055`) — inserts `notifications` rows when a conversation is assigned.
- `track_conversation_message_times()`, `stamp_conversation_closed_at()`, `stamp_deal_closed_at()` (`059`) — powers dashboard response-time & closure metrics.
- `storage_media_proxy_url()` / `normalize_storage_media_urls()` (`069`) — rewrites legacy public Supabase Storage URLs to `/api/media/...` proxy URLs.
- `merge_duplicate_contacts()` (`022`), `merge_duplicate_conversations()` (`036`), `detach_member_to_personal_account()` (`061`).

---

## 7. Supabase Storage

All three buckets started public (`008`, `016`, `023`, `039`) and were **locked down to `public = FALSE`** in [`069_private_storage_buckets.sql`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/supabase/migrations/069_private_storage_buckets.sql), with reads scoped by account RLS (`043`) and served via signed URLs.

| Bucket | Max Size | Path Pattern | Purpose | Key Files |
| --- | --- | --- | --- | --- |
| `avatars` | 2 MB | `<user_id>/avatar-<ts>.<ext>` | Team member profile avatars (`png`, `jpeg`, `webp`, `gif`) | [`profile-form.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/components/settings/profile-form.tsx#L127) |
| `flow-media` | 16 MB | `account-<account_id>/<ts>-<name>.<ext>` | Images, videos, and documents sent by visual Flows nodes | [`node-config-form.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/components/flows/forms/node-config-form.tsx#L891), [`upload-media.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/storage/upload-media.ts) |
| `chat-media` | 16 MB | `account-<account_id>/<ts>-<name>.<ext>` (outbound) or stable Meta media ID (inbound mirror) | Outbound inbox attachments, voice notes, template header samples, and **mirrored inbound WhatsApp media** (outlives Meta's ~30-day retention, issue #466) | [`message-composer.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/components/inbox/message-composer.tsx), [`template-manager.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/components/settings/template-manager.tsx), [`mirror-inbound-media.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/whatsapp/mirror-inbound-media.ts), [`webhook/route.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/api/whatsapp/webhook/route.ts#L1043) |

### Private Media Access Proxy
- **[`src/app/api/media/[bucket]/[...path]/route.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/api/media/[bucket]/[...path]/route.ts)**: authenticates either via cookie session (`getCurrentAccount`) or API key (`requireApiKey('messages:read')`), verifies `accountOwnsMedia(...)`, calls `createSignedUrl(...)` via service role, and returns a `302` redirect.
- **[`src/lib/storage/media-access.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/lib/storage/media-access.ts)**: UI signed URL TTL is **15 minutes**; Meta fetch signed URL TTL is **24 hours** (cached in memory up to 500 entries).

---

## 8. Supabase Realtime

**Published Tables (`supabase_realtime` publication):**
`messages` (`001`), `conversations` (`001`), `message_reactions` (`009`), `flow_runs` (`010`), `member_presence` (`024`), `notifications` (`027`).

**Client Subscriptions:**

| Channel Name | Table(s) | File | Purpose |
| --- | --- | --- | --- |
| `inbox-realtime` | `messages`, `conversations` | [`use-realtime.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/hooks/use-realtime.ts) → [`inbox/page.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/(dashboard)/inbox/page.tsx) & [`dashboard/page.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/(dashboard)/dashboard/page.tsx) | Live message stream, conversation updates, and reconnect/visibility resync token. |
| `reactions:<conversationId>` | `message_reactions` | [`message-thread.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/components/inbox/message-thread.tsx#L471) | Live emoji reaction inserts/updates/deletes for the open thread. |
| `total-unread-realtime` | `conversations` | [`use-total-unread.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/hooks/use-total-unread.ts#L48) | Sidebar unread badge count (isolated channel from `inbox-realtime`). |
| `browser-notifications` | `messages` | [`use-browser-notifications.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/hooks/use-browser-notifications.ts#L123) | Triggers OS/browser notifications on inbound customer messages. |
| `presence:<accountId>` | `member_presence` | [`use-presence.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/hooks/use-presence.ts#L84) | Live online/offline team member indicators (subscribes before snapshot fetch so events aren't missed). |
| `notifications-page:<accountId>` | `notifications` | [`notifications/page.tsx`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/app/(dashboard)/notifications/page.tsx#L80) | Live feed updates on the Notifications page. |
| `notifications-unread-count:<accountId>` | `notifications` | [`use-unread-notifications.ts`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/src/hooks/use-unread-notifications.ts#L40) | Header/sidebar unread notifications bell badge. |

---

## 9. Feature-by-Feature Code Map

| Feature Area | Key Entry Points | What Supabase Provides |
| --- | --- | --- |
| **Dashboard** | `src/app/(dashboard)/dashboard/page.tsx`, `src/lib/dashboard/overview.ts`, `queries.ts` | `dashboard_overview` RPC, activity feed queries, Realtime refresh trigger |
| **Shared Inbox** | `src/app/(dashboard)/inbox/page.tsx`, `src/components/inbox/*`, `src/lib/inbox/*`, `src/lib/conversations/*` | `conversations`, `messages`, `message_reactions`, `quick_replies`, `chat-media` bucket, Realtime channels |
| **Contacts & Tags** | `src/app/(dashboard)/contacts/page.tsx`, `src/components/contacts/*`, `src/lib/contacts/*`, `/api/contacts/[id]/tags` | `contacts`, `tags`, `contact_tags`, `custom_fields`, `contact_custom_values`, `contact_notes`, `filter_contacts_by_tags` RPC |
| **Sales Pipelines** | `src/app/(dashboard)/pipelines/page.tsx`, `src/components/pipelines/*`, `deals-settings.tsx` | `pipelines`, `pipeline_stages`, `deals` (with same-account trigger `068`) |
| **Broadcasts** | `src/app/(dashboard)/broadcasts/*`, `src/hooks/use-broadcast-sending.ts`, `/api/whatsapp/broadcast/**`, `src/lib/whatsapp/broadcast-*.ts` | `broadcasts`, `broadcast_recipients`, atomic creation RPC, incremental count triggers, delivery lease RPCs |
| **Automations** | `src/app/(dashboard)/automations/*`, `/api/automations/**`, `src/lib/automations/*` | `automations`, `automation_steps`, `automation_logs`, `automation_pending_executions`, cron draining, service-role execution |
| **Visual Flows** | `/api/flows/**`, `src/lib/flows/*`, `src/components/flows/forms/node-config-form.tsx` | `flows`, `flow_nodes`, `flow_runs`, `flow_run_events`, `replace_flow_graph` RPC, timeout cron RPC, `flow-media` bucket |
| **AI Assistant & Knowledge Base** | `/api/ai/**`, `src/lib/ai/*` | Encrypted keys in `ai_configs`, `ai_knowledge_documents`/`chunks` (`fts` + `pgvector`), `claim_ai_reply_slot` RPC, `ai_usage_log` |
| **WhatsApp Cloud API & Webhooks** | `/api/whatsapp/config/**`, `/api/whatsapp/webhook/route.ts`, `/api/whatsapp/send`, `/react`, `/health`, `/media/[mediaId]`, `/templates/**`, `src/lib/whatsapp/*` | Encrypted tokens in `whatsapp_config`, `message_templates`, `pending_message_statuses`, `bump_conversation_on_inbound` RPC, inbound media mirroring to `chat-media` |
| **Team / Account / Invites** | `/api/account/**`, `/api/invitations/**`, `src/app/join/[token]/page.tsx`, `src/components/settings/*` | `accounts`, `profiles`, `account_invitations`, `member_presence`, `leave_account`/`remove_account_member`/`set_member_role`/`transfer_account_ownership`/`peek_invitation`/`redeem_invitation`/`touch_presence` RPCs |
| **Public REST API (`/api/v1`) & Webhooks** | `src/app/api/v1/**`, `src/lib/auth/api-context.ts`, `src/lib/api-keys/*`, `src/lib/webhooks/deliver.ts` | `api_keys` (hashed), `webhook_endpoints` (encrypted secret), `record_webhook_failure` RPC, service-role queries explicitly filtered by `accountId` |
| **Health Probe** | `src/app/api/health/route.ts`, `src/lib/health/report.ts` | Lightweight `HEAD` query against `accounts` with 2 s timeout and 5 s cache |
| **Key Rotation Script** | `scripts/reencrypt-secrets.mts`, `src/lib/whatsapp/secret-rotation.ts` | Service-role batch re-encryption of `whatsapp_config`, `ai_configs`, and `webhook_endpoints` |
| **MCP Server (`mcp-server/`)** | `mcp-server/package.json` | **Does NOT connect to Supabase directly.** Calls `/api/v1/*` with a Bearer API key, which resolves to Supabase on the Next.js server. |

---

## 10. Current Project Status & Key Takeaways

1. **Why `/dashboard` currently logs `PGRST205` & `PGRST202`:**
   `supabase migration list --remote` confirmed that **none of migrations `001`–`070` have been applied** to the linked remote Supabase project (`opfenotxewwqaponkrtv`).
   - Missing `public.profiles` (`001`) → breaks `AuthProvider.fetchProfile`, `[getCurrentAccount]`, and causes `GET /api/whatsapp/health` to return `403`.
   - Missing `public.dashboard_overview(p_days, p_tz)` (`059`/`068`) → breaks dashboard overview loading.
   - **Fix:** Run `supabase db push --remote`.
2. **Existing Auth user caveat:**
   `handle_new_user()` (`017`) only runs on **new** `auth.users` inserts — it does not backfill already-existing users. After pushing migrations, either delete & re-sign-up any pre-existing test user, or manually insert matching `accounts` and `profiles` rows.
3. **Architecture strengths:**
   - Clean singleton browser client prevents auth lock contention.
   - Strict multi-tenant RLS + DB triggers + `064` explicit grants + `069` private storage buckets with signed URLs.
   - Atomic RPCs eliminate race conditions in inbound unread counts, broadcast creation, broadcast delivery leases, AI reply caps, and ownership transfers.
   - Point lookups in `getCurrentAccount()` and `use-auth.tsx` avoid PostgREST FK-embed schema cache failures.
4. **Cleanup opportunities:**
   - Consolidate the 5 duplicated `supabaseAdmin()` singletons into one shared module (e.g., `src/lib/supabase/admin.ts`).
   - Once CSP report-only violations are verified clean in production, promote `Content-Security-Policy-Report-Only` to `Content-Security-Policy` in `next.config.ts`.
