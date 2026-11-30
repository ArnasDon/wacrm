# WACRM Branding Customization Brief — Planner Input

> **Purpose:** Structured briefing for a planner agent to phase the work. This file is descriptive only. No code in this file is executable. All file paths are relative to repo root unless absolute. Safety guardrails in §3 are hard constraints — any phase that violates them must stop and ask before proceeding.

---

## 1. Application Overview

### 1.1 What WACRM Is
WACRM is a **self-hostable, multi-tenant CRM for WhatsApp** built on **Next.js 16.2 App Router (output: standalone) + React 19 + Supabase (Postgres + Auth + Storage + Realtime) + Meta Graph API v21.0**. See `package.json:42`, `next.config.ts:70`, `supabase/migrations/*`.

Core domains:

- **Shared Inbox** — conversations + messages + reactions, per-contact threads (`src/app/(dashboard)/inbox/page.tsx:35`, `src/app/api/whatsapp/webhook/route.ts:183`).
- **Contacts / Tags / Custom Fields** — deduped by `phone_normalized` (`src/lib/contacts/dedupe.ts`), tag-filtered via `filter_contacts_by_tags` RPC.
- **Pipelines / Deals** — Kanban (`src/components/pipelines/pipeline-board.tsx:58`) with `accounts.default_currency` (`supabase/migrations/021_account_default_currency.sql:23`).
- **Broadcasts** — template fan-out with `delivery_locked_at` CAS + resume (`src/lib/whatsapp/broadcast-core.ts:85`, `src/lib/whatsapp/broadcast-resume.ts:67`, `src/app/api/whatsapp/broadcast/[id]/resume/route.ts:67`).
- **Flows (xyflow visual)** vs **Automations (flat steps + wait suspension)** — two engines with precedence (`src/lib/flows/engine.ts:867`, `src/lib/automations/engine.ts:67`, `src/app/api/whatsapp/webhook/route.ts:791` `dispatchInboundToFlows` then automations).
- **AI** — BYO `ai_configs` + knowledge RAG + autoreply with `claim_ai_reply_slot` (`src/lib/ai/auto-reply.ts:42`).
- **Public API `src/app/api/v1/*`** — `wacrm_live_` keys (`src/lib/api-keys/store.ts`) + scopes (`src/lib/api-keys/scopes.ts:16`).
- **Outbound webhooks** — `X-Wacrm-*` headers (`src/lib/webhooks/deliver.ts:118`) + SSRF guard (`src/lib/webhooks/ssrf.ts:96`).

### 1.2 Tenancy & Data Flow (load-bearing)

- **Tenancy column:** `accounts.id` → every operational table `account_id NOT NULL` added in `supabase/migrations/017_account_sharing.sql:176`. RLS is `is_account_member(account_id, min_role)` (`017:136`, `roles.ts:32 rank owner 4 > admin 3 > agent 2 > viewer 1`). `profiles.account_id / account_role` is source of truth.
- **Two Supabase clients:** `src/lib/supabase/server.ts:4` (anon + cookies, RLS-scoped) vs `src/lib/supabase/client.ts:9` (browser singleton) vs `src/lib/flows/admin-client.ts:8` etc (service_role, bypasses RLS — must filter `account_id` manually, comment `src/lib/auth/api-context.ts:22`).
- **Auth planes (never mixed):**
  - Human dashboard: `src/lib/auth/account.ts:106 getCurrentAccount()` → `src/middleware.ts:73` + `src/app/(dashboard)/dashboard-shell.tsx:24` + `src/hooks/use-auth.tsx:162 AuthProvider`.
  - Machine API: `src/lib/auth/api-context.ts:80 requireApiKey` + `scopes.ts`.
  - Meta inbound: `src/lib/whatsapp/webhook-signature.ts:21` HMAC `x-hub-signature-256` in `src/app/api/whatsapp/webhook/route.ts:189` (401, not 200).
  - Cron: `Bearer CRON_SECRET` in `src/app/api/flows/cron/route.ts` etc.
- **Inbound webhook pipeline:** `rawBody=request.text():186` → verify → `after(()=>processWebhook):218` (`maxDuration 60:23`, Vercel freeze fix #301) → `processWebhook:229` (template vs status vs message branches) → `processMessage:575` (contact → conversation → `parseMessageContent:632` + `mirrorInboundMedia` → `messages.upsert onConflict conversation_id,message_id ignoreDuplicates:721` → `rpc bump_conversation_on_inbound:749` → flows → automations → AI → `dispatchWebhookEvent message.received:890`).
- **Outbound:** `src/lib/whatsapp/send-message.ts:187 sendMessageToConversation` (validate → decrypt `whatsapp_config.access_token` + GCM upgrade `272` → resolve `reply_to` → `resolveTemplateRow` + `buildSendComponents` → `phoneVariants` retry → persist `messages(agent,sent)` → bump `conversations` → pause flow `paused_by_agent:514`). Broadcast via `src/lib/whatsapp/broadcast-core.ts`.
- **Theme today:** device-scoped `localStorage` `wacrm.theme` / `wacrm.mode` (`src/lib/themes.ts:28,48`, `src/hooks/use-theme.tsx:50`, `src/app/layout.tsx:48 THEME_BOOT_SCRIPT:58` inserted `beforeInteractive:104`, `suppressHydrationWarning:94`, `src/app/globals.css:87` `html[data-theme]` + `html[data-mode]`). `src/components/settings/appearance-panel.tsx:11` has no DB save. Only DB org identity is `accounts.name` + `accounts.default_currency`.

### 1.3 Current Branding Surfaces (hardcoded, instance-wide)

- `src/app/layout.tsx:23-31 metadata title "wacrm"` + `43 viewport themeColor "#020617"` + `18 Inter` font.
- `src/app/icon.tsx:25` favicon violet `#7c3aed` + white chat glyph (edge `ImageResponse`).
- `src/components/layout/sidebar.tsx:92 navItems` + `190 logo MessageSquare bg-primary` + `304 account strip`.
- `messages/en.json`, `messages/ko.json` via `src/i18n/request.ts:7` (`useTranslations`).
- `src/app/globals.css:150` accent blocks per `THEME_IDS` + `src/lib/themes.ts:16 THEME_IDS=[violet,emerald,cobalt,amber,rose] DEFAULT violet:26`.
- No `logo_url` / `primary_color` / `brand_*` column exists; no `branding` table; no `app_settings` singleton (verified by `supabase/migrations/*` scan — 39 files, only `accounts.name` + `default_currency` are org config).

---

## 2. Customization Objective

### 2.1 Goal
Make **every branding surface configurable by an `admin` from the dashboard Settings** (no code deploy, no env edit), so the product feels owned by the deploying organization while **zero CRM behavior changes**.

### 2.2 Scope — What Must Become Configurable

| Surface | Current | Desired (admin Settings) |
|---|---|---|
| **Organization name / tagline** | `accounts.name` (already per-account, admin edit via `src/app/api/account/route.ts:41 PATCH admin+`) | Keep, surface in new `Settings → Branding` with live preview |
| **Logo (light + dark) + favicon** | Hardcoded `MessageSquare` in `sidebar.tsx:190`, `icon.tsx:25` | Upload `png/jpeg/webp/svg` per `account_id`, stored in new `branding-logos` bucket, `public true` like `chat-media` (`023:38`). Preview + remove + replace |
| **Primary color / accent** | Fixed `THEME_IDS` palette (`themes.ts:16`, `globals.css:150`) | Free-form `oklch`/`#hex` **or** constrained to palette + custom override; writes `brand_primary` |
| **Theme / Mode default** | `DEFAULT_THEME violet:26` / `DEFAULT_MODE dark:46` + per-device `localStorage` | Per-account default `brand_theme_id` + `brand_mode`; client `localStorage` can still override per-device with "Use org default" reset |
| **App title / sidebar title** | `layout.tsx:23 "wacrm"` + `Sidebar.title` i18n | Derive from `brand_name` / `accounts.name` when set, fallback to defaults |
| **Email sender / invite URL domain** | Hardcoded fallback `https://wacrm.tech` in `src/lib/auth/invitations.ts:57`, Supabase dashboard email templates | Domain field in brand panel; invite URL uses it; email sender remains Supabase dashboard setting (instance-wide, not per-account) — document, don't duplicate |

**Out of scope for this brief (explicitly do not touch):** WhatsApp/Meta/Supabase/OpenAI provider wording where it describes the actual integration, database schema beyond additive `accounts` columns, API route paths, env var names, `wacrm_live_` + `X-Wacrm-*` protocol identifiers.

### 2.3 Tenancy Decision for Planner

- **Recommended: per-`account_id` branding** (each tenant brands its own inbox). Follows existing `accounts.default_currency` precedent (`021:23`), reuses `accounts_update admin+` RLS (`017:631`), read via `useAuth().account` (`src/hooks/use-auth.tsx:238` point lookup to avoid `PGRST200` stale cache `#294`). No new table.
- **Alternative (defer): instance-wide `app_settings` singleton** — only if operator wants one brand for all tenants. Requires new table + service-role read in unauthenticated `layout.tsx:80` (adds latency) — zero precedent.
- **Planner must ask org** which tenancy to implement in Phase 0; default to per-`account_id` if unclear.

### 2.4 Non-Goals

- No change to `contacts`, `conversations`, `messages`, `broadcasts`, `flows`, `automations`, `ai_configs` logic.
- No migration of `wacrm_live_` keys, webhook headers, `localStorage` keys without explicit migration plan.
- No change to `next.config.ts:137 headers()` cache/CSP shape beyond `img-src` already `https:` (`:51`).

---

## 3. Safety Guardrails — Hard Constraints (STOP Conditions)

Any planner phase that would violate these must **stop, report, and ask** before editing.

### 3.1 Never Touch

| Guardrail | Reason if broken | Files that prove it |
|---|---|---|
| **DB schema beyond additive nullable columns on `accounts`** | RLS `is_account_member` depends on `account_id`; column rename/drop → `ForbiddenError` `src/lib/auth/account.ts:131` everywhere, app read-only | `017_account_sharing.sql:384-598`, `021:23` precedent |
| **API paths + env var names** (`/api/*`, `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY`, `META_APP_SECRET`, `CRON_SECRET`) | `v1/*` contracts; `meta-api.ts:54` Meta calls fail; `api-context.ts:80` key lookup fails | `src/app/api/v1/*`, `src/lib/auth/api-context.ts:59` |
| **Protocol identifiers** `wacrm_live_` (`src/lib/api-keys/store.ts`) + `X-Wacrm-Signature/Event/Webhook-Id` (`src/lib/webhooks/deliver.ts:118`, `src/lib/webhooks/sign.ts`) + `upload-media.ts:72 account-<id>/` path convention | Customers' stored keys + webhook verifiers break — compatibility migration project | `src/lib/webhooks/ssrf.ts:96`, `src/lib/storage/upload-media.ts:56` |
| **`localStorage` keys** `wacrm.theme` / `wacrm.mode` (`themes.ts:28,48`) + `wacrm:inbox:contact-panel-open` (`inbox/page.tsx:22`) | Rename without 2-key read (`new ?? old`, write new, lazy delete old) = users lose theme/panel pref; `layout.tsx:48 boot script` hydration mismatch despite `suppressHydrationWarning:94` | `src/hooks/use-theme.tsx:50`, `src/app/layout.tsx:58` |
| **Encryption format** `iv:ciphertext:authTag` GCM (`src/lib/whatsapp/encryption.ts:37`) | Re-encrypt with wrong key/format → `decrypt` throws → webhook `GET 403:169`, sends fail `send-message.ts:298` | `src/lib/whatsapp/encryption.ts:51`, `src/lib/whatsapp/webhook-signature.ts:21` |
| **Cache/CSP** `next.config.ts:137 headers()` (`s-maxage 300 stale-while-revalidate 86400:149` + `CSP-Report-Only:39`) | Hostinger 1yr edge cache bug fix `next.config.ts:100`; `/_next/static` immutable breaks HMR `allowedDevOrigins:87` | `next.config.ts:22` |
| **`messages` / `conversations` shape** `ALLOWED_CONTENT_TYPES` (`webhook:667`), `CONVERSATION_SELECT` joins, `is_account_member` RLS on child tables `017:486` | Insert fails `CHECK` constraint; realtime hydrate returns `Unknown` (`inbox/page.tsx:131 hydrateConversation`) | `001_initial_schema.sql:161`, `037_webhook_broadcast_reliability.sql` |

### 3.2 Safety Pathways (how to stay safe)

1. **Tenant column pattern:** `ALTER TABLE accounts ADD COLUMN IF NOT EXISTS <col> TEXT DEFAULT NULL + CHECK regex` (mirror `021:23`). No RLS change — `accounts_update admin+` (`017:633`) already covers. Validate server-side double (client regex + `CHECK`).
2. **Auth gating:** `requireRole('admin')` (`src/lib/auth/account.ts:182`) on any `PATCH /api/account/*` + `checkRateLimit('admin:branding:'+userId, RATE_LIMITS.adminAction:30/min)` (`src/app/api/account/route.ts:49`). Client also `disabled={!canEditSettings}` (`roles.ts:79`) + `useAuth:canEditSettings`. RLS is final backstop.
3. **Upload path:** `account-<account_id>/logo-<ts>.<ext>` via `buildMediaPath` + `uploadAccountMedia('branding-logos')` (`src/lib/storage/upload-media.ts:56,94`), `public true 4MiB` bucket with `EXISTS (profiles 'account-'||account_id = foldername[1])` RLS (`023:92` pattern), `getPublicUrl` then `accounts.update({brand_logo_url})`. Reuse `profile-form.tsx:69` `ALLOWED_MIME + MAX_BYTES + URL.createObjectURL revoke` + `deleteAccountMedia` on remove.
4. **Hydration without flash:** Keep `layout.tsx:58 boot script` as-is (reads `localStorage`). Add client `useBrand()` effect after `profileLoading false` → `if (account.brand_theme_id) setTheme(...)` + `document.documentElement.style.setProperty('--primary', brand_primary)` (overrides `globals.css:150` without SSR `cookies()` in layout). Accounts with `null` brand still show local pref. True per-account favicon via edge `icon.tsx` reading cookie is phase 2 (defer).
5. **`i18n` values only:** Change `messages/en.json` **values**, never keys (`useTranslations("Sidebar")` breaks if key removed).
6. **Sidebar/Inbox props:** Keep `href` values (`settings-sections.ts:24`), keep `ConversationList:25 activeConversationId/onSelect/conversations` + `MessageThread:64` props — style-only polish inside primitives (`src/components/ui/*` `cva` variants).
7. **Verification per phase:** `npm run typecheck`, `npm test` (`vitest`), `npm run build` (checks `withNextIntl: next.config.ts:4` + boot script injection). Manual: viewer cannot save (403), admin save → `refreshProfile: use-auth:392` → sidebar logo/color + `?tab=branding` preview persist, new device (different `localStorage`) still shows DB brand (proves per-account not device), `403` for viewer via RLS.

### 3.3 When to Stop

- If a branding change requires a new env var, a migration that mutates `account_id`, or a rename of a storage path / API key prefix / webhook header — stop and propose migration plan with dual-read.
- If `appearance-panel.tsx:11` local-only pattern is copied for a must-be-shared setting — stop; that pattern is device-scoped by design.
- If `globals.css` token split (`:87` neutrals vs accent) would be collapsed into one — stop; orthogonal `data-theme` / `data-mode` cascade matters.
- If `layout.tsx:80` would need `supabase.auth.getUser()` to render branding — stop; unauthenticated SSR adds latency + `withRefreshedCookies: middleware.ts:38` coupling; prefer client override as above.

---

## 4. Recommended Safe Customizations — For Planner Phasing

> Planner should order these from lowest risk → highest, each independently shippable and rollback-safe (nullable cols fallback to defaults).

### 4.1 Phase 0 — Foundation (no visual change yet)

- Add migration `supabase/migrations/02x_branding.sql`: `brand_name TEXT`, `brand_logo_url TEXT`, `brand_logo_dark_url TEXT`, `brand_favicon_url TEXT`, `brand_primary TEXT`, `brand_theme_id TEXT`, `brand_mode TEXT` — all `DEFAULT NULL` + `CHECK` (primary `^oklch\(.*\)$|^#[0-9a-fA-F]{6}$`, theme `IN THEME_IDS`, mode `IN ('light','dark')`). Mirror `021:23`.
- Add migration `02y_branding_storage.sql`: bucket `branding-logos` `public true 4MiB` `png/jpeg/webp/svg` path `account-<id>/` RLS `023:92` pattern, `ON CONFLICT DO UPDATE` UPSERT.
- Extend `src/types/index.ts` + `src/lib/themes.ts:102 isThemeId` / `src/hooks/use-theme.tsx` helpers + `src/lib/auth/account.ts:81 AccountContext` + `src/hooks/use-auth.tsx:40 AccountSummary` to select new cols (keep `defaultCurrency` fallback pattern `account?.brand_primary ?? DEFAULT`).
- Create `src/lib/brand.ts` constants only (presentation — `BRAND_FALLBACK`, `isBrandPrimary` validator) — no import in `api/*`, `lib/auth/*`, `lib/whatsapp/*`.

### 4.2 Phase 1 — Basic White-Label (1–2d) — user-visible, still safe

- `BrandingPanel` `src/components/settings/branding-panel.tsx` — sections `Identity` (app name 40ch, `MAX_NAME_LEN 80: account/route.ts:39`), `Logo` (light+dark upload, preview revoke, `2-4MiB` MIME, `buildMediaPath` + `uploadAccountMedia` + `getPublicUrl`, `deleteAccountMedia` on remove), `Color/Theme` (palette grid `THEMES:69` + free-form `oklch`/`#` picker), `Preview` (sidebar/header mock using `globals.css:87` tokens). Writes via `supabase.from('accounts').update({brand_*}).eq('id',accountId)` + `refreshProfile:67` + `toast` (as `deals-settings.tsx:53`) or `PATCH /api/account/branding` (`requireRole admin: account/route.ts:43`) — pick one pattern, not both. Client `disabled={!canEditSettings}`.
- Wire `src/components/layout/sidebar.tsx:190` logo `src={account.brand_logo_url ?? primary fallback}` + `title={account.brand_name ?? account.name}` (keep `href`), `src/components/layout/header.tsx:32` title. No `href` change.
- Wire `src/app/(dashboard)/settings/page.tsx:72` + `src/components/settings/settings-sections.ts:24` `branding` entry (`group:'workspace' icon:Palette`), `settings-rail.tsx:58` auto-renders.
- Client hydration: `useBrand` effect after `profileLoading false` applies `brand_theme_id` via `setTheme: use-theme:83` + `brand_primary` via `style.setProperty('--primary')` (no `layout.tsx` SSR change).
- Keep `src/app/layout.tsx:23 metadata` + `src/app/icon.tsx:25` static for now — dynamic favicon per `account_id` needs cookie read (defer to phase 3).

### 4.3 Phase 2 — Polish (3–7d, opt) — wider visual consistency

- Component polish with prop preservation: `src/components/ui/*` `cva` variants, `src/components/dashboard/*` cards/charts, `src/components/inbox/*` list/thread density, empty states `dashboard/empty-state.tsx`, skeletons (`src/components/dashboard/skeleton.tsx`). No prop shape change.
- `messages/en.json` + `ko.json` **values** reword `WACRM` → org short where user-facing (keep provider terms `WhatsApp`, `Meta`, `Supabase` where technical).
- `src/app/globals.css:150` — keep orthogonal `data-theme` / `data-mode` split (`:60` comment); add org swatch as new `html[data-theme="<org>"]` block using `THEMES:69` swatch shape, or rely on `brand_primary` inline override — prefer palette entry for consistency.
- Docs/repo identity `package.json:2 name`, `Dockerfile LABEL`, `mcp-server/package.json`, `README.md` — distribution only, not runtime.

### 4.4 Phase 3 — External Identity (1–2d) — deployment coupling, do last

- Set `NEXT_PUBLIC_SITE_URL` + `ALLOWED_DEV_ORIGINS` + `supabase/config.toml` `project_id`; update `Supabase Auth → Site URL + email templates + sender` to org domain (instance-wide, not per-account) — test `?invite=` deep link `middleware.ts:57` + invite URL fallback `lib/auth/invitations.ts:57` (change `https://wacrm.tech` to org domain).
- Optional per-account favicon: make `src/app/icon.tsx` read `accountId` from `cookies()` + service-role to fetch `accounts.brand_favicon_url` — adds edge latency, only if needed.
- `next.config.ts:51 img-src https:` already covers Supabase public bucket; no CSP change for uploads (verify `media-src blob:` for `blob:` previews).

### 4.5 Planner Phasing Guidance

- Order: `0 Foundation` → `1 White-label` → `2 Polish` → `3 External`. Each phase independently revertible (nullable cols + defaults). Do not merge `0+1` — `0` has DB migration that must land before any `useAuth` select.
- Per-phase acceptance: viewer blocked, admin persist + cross-device visibility, `typecheck && test && build` green, no `localStorage` key rename, no `X-Wacrm-*` / `wacrm_live_` change.
- Ask before phase 3 if org wants per-account vs instance-wide email domain (they differ).

---

## 5. Reference — File Inventory (for planner to verify existence before editing)

- Tenancy: `supabase/migrations/017_account_sharing.sql:60`, `021_account_default_currency.sql:23`, `src/lib/auth/account.ts:106`, `src/lib/auth/roles.ts:18`, `src/hooks/use-auth.tsx:40,238,392`, `src/app/api/account/route.ts:41`
- Theme: `src/lib/themes.ts:16,26,28,48`, `src/hooks/use-theme.tsx:50,83`, `src/app/layout.tsx:23,43,48,58,91`, `src/app/globals.css:87,150`, `src/components/settings/appearance-panel.tsx:11`
- Branding today: `src/app/icon.tsx:25`, `src/components/layout/sidebar.tsx:92,190,304`, `messages/en.json`, `messages/ko.json`, `src/i18n/request.ts:7`
- Webhook/broadcast: `src/app/api/whatsapp/webhook/route.ts:183,791`, `src/lib/whatsapp/send-message.ts:187`, `src/lib/whatsapp/broadcast-core.ts:85`
- Storage: `src/lib/storage/upload-media.ts:56,94`, `supabase/migrations/008_profile_avatars_storage.sql:21`, `016_flow_media.sql:63`, `023_chat_media.sql:44`, `039_inbound_media_mirror.sql:89`
- Settings IA: `src/app/(dashboard)/settings/page.tsx:72`, `src/components/settings/settings-sections.ts:24`, `settings-rail.tsx:58`, `src/components/settings/deals-settings.tsx:53` (direct update pattern), `profile-form.tsx:69` (avatar upload pattern), `src/middleware.ts:38,57,73`

---

*End of brief — planner should produce phased plan referencing these sections and must not allocate work that violates §3 without an explicit migration sub-plan.*
