# Migration Progress — Supabase → MongoDB + Mongoose

- **Branch:** `feat/mongodb-mongoose-migration`
- **Plan:** [`MONGODB_MIGRATION_PLAN.md`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/MONGODB_MIGRATION_PLAN.md)
- **Inventory:** [`MIGRATION_INVENTORY.md`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/MIGRATION_INVENTORY.md)
- **Assumption:** No live data or real user to keep (linked Supabase project `opfenotxewwqaponkrtv` has 0 of 68 migrations applied).

## Completed

- [x] **Phase 0: Inventory** — `38410ae`
  - Parsed all 68 SQL migrations (`001`–`070`), `src/`, and `scripts/` into `MIGRATION_INVENTORY.md`
  - Verified discrepancies vs `SUPABASE_README.md`: **113** active RLS policies (vs 76 in `017`), **27** active triggers, **45** SQL functions, **86** indexes, **122** `GRANT`/`REVOKE` statements, **42** `.auth.*` calls, **6** `.storage` refs.

- [x] **Phase 1: Foundation and models** — `d540960`
  - Installed `mongoose` + `mongodb-memory-server`
  - Built `src/lib/db/schema-helpers.ts`, `mongoose.ts`, `transaction.ts`, all **34 Mongoose models**, `repositories/integrity.ts`, `scripts/sync-indexes.mts` (`npm run db:indexes`), ESLint Invariant #2 rule, and replica-set tests (`src/lib/db/foundation.test.ts`).

- [x] **Phase 2: Auth and accounts**
  - Installed `better-auth` (`1.7.31`), `nodemailer` (`11.1.0`), `@types/nodemailer`
  - Built `src/lib/email/mailer.ts` (server-only Nodemailer helper; refuses unmocked SMTP in tests; never logs tokens/URLs/credentials)
  - Built `src/lib/db/repositories/account-errors.ts`, `account.repo.ts`, `invitation.repo.ts`:
    - Retry-safe/idempotent `ensurePersonalAccountForUser` (replaces `handle_new_user`)
    - Full role matrix + transactional `setMemberRole`, `removeAccountMember`, `leaveAccount`, `transferAccountOwnership`
    - Atomic guarded `redeemInvitationByTokenHash` (with all 23 domain-collection data-loss checks), `peekInvitationByTokenHash`
    - Explicit field allow-lists on `updateAccountSettings` and `updateProfileAllowListed`
  - Configured Better Auth (`src/lib/auth/auth.ts`, `auth-client.ts`, `/api/auth/[...all]/route.ts`) with MongoDB adapter, UUID IDs, email verification, password reset (rate-limited + non-enumerating), email change, and global session revocation
  - Rewrote `src/middleware.ts`, `src/lib/auth/account.ts`, `src/lib/auth/session-user.ts`, `src/hooks/use-auth.tsx`, `/auth/callback/route.ts`, `/api/account/*`, `/api/invitations/*`, auth pages (`login`, `signup`, `forgot-password`, `reset-password`), `sessions-card.tsx`, `password-form.tsx`, `profile-form.tsx` (email/profile save; avatar upload remains for Phase 4 Cloudinary), and `join/[token]/page.tsx`
  - Added replica-set tests (`account-invitation.test.ts`), `mailer.test.ts`, updated `middleware.test.ts`, `account.test.ts`, `leave/route.test.ts`, `callback/route.test.ts`, and bridged auth mocks on 6 Phase 3 `whatsapp/*` route tests without modifying any assertions
  - Note: `AccountContext.supabase` and `getSessionUser().supabase` stay temporarily as `@deprecated Phase 3` seams until Phases 3 & 4 migrate the remaining routes.

## Open Questions (Confirm Before Phase 4 / Deploy)

1. **Cloudinary upload limit:** Free plan caps images and `raw` files at **10 MB** (video 100 MB), while this app currently allows **16 MB**. Upgrade plan or lower limit? *(Do not change limits silently.)*
2. **Cloudinary PDF delivery:** Confirm PDF delivery is enabled on the target Cloudinary account.
3. **Upload request-size limit:** Confirm hosting request body-size limit before choosing API-route upload proxy vs server-signed direct browser upload.
4. **SMTP provider:** Which SMTP service for staging/production? *(Local mail catcher in dev, mock in tests.)*
5. **Realtime scaling:** Single app instance (in-memory SSE bus) or multiple instances (needs Redis pub/sub)?
6. **MongoDB hosting & Search:** MongoDB Atlas vs self-hosted Replica Set + `mongot` (minimum server version check required for Search/Vector Search)?

## Next Step

- **Phase 3: Features** (move server code, browser queries via API routes, RPCs, and triggers together, in order):
  1. Contacts, tags, custom fields, notes, pipelines, deals
  2. WhatsApp config, templates, conversations, messages, reactions, quick replies, webhook, send
  3. Broadcasts
  4. Automations, flows, cron routes
  5. AI config, knowledge, auto-reply, usage
  6. Dashboard, notifications, API keys, `/api/v1`, outbound webhooks, health, `scripts/reencrypt-secrets.mts`

## Phase Status

| Phase | Status | Notes |
| --- | --- | --- |
| Phase 0: Inventory | **Done** (`38410ae`) | `MIGRATION_INVENTORY.md` + `MIGRATION_PROGRESS.md` |
| Phase 1: Foundation & Models | **Done** (`d540960`) | 34 models, integrity helpers, ESLint rule, replica-set tests |
| Phase 2: Auth & Accounts | **Done** | Better Auth + Nodemailer + account/invite repos & tests |
| Phase 3: Features (1–6) | Next | Start with Group 1: contacts, tags, custom fields, notes, pipelines, deals |
| Phase 4: Realtime & Storage | Pending | Needs Cloudinary 10 MB vs 16 MB + PDF delivery + Redis confirmations |
| Phase 5: Cleanup | Pending | Ask before deleting `supabase/` |
