# Migration Progress — Supabase → MongoDB + Mongoose

- **Branch:** `feat/mongodb-mongoose-migration`
- **Plan:** [`MONGODB_MIGRATION_PLAN.md`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/MONGODB_MIGRATION_PLAN.md)
- **Inventory:** [`MIGRATION_INVENTORY.md`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/MIGRATION_INVENTORY.md)
- **Assumption:** No live data or real user to keep (linked Supabase project `opfenotxewwqaponkrtv` has 0 of 68 migrations applied).

## Completed

- [x] **Phase 0: Inventory** — `38410ae`
  - Parsed all 68 SQL migrations (`001`–`070`), `src/`, and `scripts/` into `MIGRATION_INVENTORY.md`
  - Verified discrepancies vs `SUPABASE_README.md`: **113** active RLS policies (vs 76 in `017`), **27** active triggers, **45** SQL functions, **86** indexes, **122** `GRANT`/`REVOKE` statements, **42** `.auth.*` calls, **6** `.storage` refs.

- [x] **Phase 1: Foundation and models**
  - Installed `mongoose` and `mongodb-memory-server` (devDependency)
  - Implemented `src/lib/db/schema-helpers.ts`, `src/lib/db/mongoose.ts` (cached singleton, `bufferCommands: false`, `autoIndex: false`), `src/lib/db/transaction.ts` (`withTransaction`)
  - Implemented all **34 Mongoose models** (33 app collections + `media_assets`) under `src/lib/db/models/`:
    - Embedded `contact_tags` → `contacts.tagIds[]` & `contact_custom_values` → `contacts.customValues{}`
    - Embedded `automation_steps` → `automations.steps[]` (stable string UUID `_id`)
    - Embedded `flow_nodes` → `flows.nodes[]` (stable string UUID `_id`, unique `nodeKey` per flow)
    - Recreated all unique, partial-unique, enum, and CHECK-equivalent validators (including empty-string allowance for `contacts.phone` and `profiles.fullName`)
    - Zero speculative TTL indexes added (none existed in SQL)
  - Implemented `src/lib/db/repositories/integrity.ts` (explicit cascade, `SET NULL`, and `assertAccountId` helpers)
  - Added `scripts/sync-indexes.mts` and `"db:indexes"` npm script
  - Enforced **Invariant #2** in `eslint.config.mjs` (only `src/lib/db/repositories/` may import Mongoose models)
  - Added replica-set test suite `src/lib/db/foundation.test.ts` (UUID `id` transform, transaction rollback, unique/partial-unique indexes, CHECK validators, cascades/`SET NULL`, cross-account isolation)

## Open Questions (Confirm Before Phase 2 / 4)

1. **Cloudinary upload limit:** Free plan caps images and `raw` files at **10 MB** (video 100 MB), while this app currently allows **16 MB**. Upgrade plan or lower limit? *(Do not change limits silently.)*
2. **Cloudinary PDF delivery:** Confirm PDF delivery is enabled on the target Cloudinary account.
3. **Upload request-size limit:** Confirm hosting request body-size limit before choosing API-route upload proxy vs server-signed direct browser upload.
4. **SMTP provider:** Which SMTP service for staging/production? *(Local mail catcher in dev, mock in tests.)*
5. **Realtime scaling:** Single app instance (in-memory SSE bus) or multiple instances (needs Redis pub/sub)?
6. **MongoDB hosting & Search:** MongoDB Atlas vs self-hosted Replica Set + `mongot` (minimum server version check required for Search/Vector Search)?

## Next Step

- **Phase 2: Auth and accounts**
  - Install `better-auth` and `nodemailer` (`@types/nodemailer`)
  - Implement `src/lib/email/mailer.ts` (server-only Nodemailer hook, mock in tests, mail catcher in dev, no token logging, rate-limit, non-enumerating responses)
  - Configure Better Auth with MongoDB adapter + retry-safe signup transaction creating personal `Account` + `Profile`
  - Rewrite `src/middleware.ts`, `src/lib/auth/account.ts`, `src/lib/auth/session-user.ts`, `src/hooks/use-auth.tsx`, `/api/account/*`, and `/api/invitations/*`
  - Add tests covering signup (incl. retry safety), invite peek/redeem, role change, leave, removal, and ownership transfer

## Phase Status

| Phase | Status | Notes |
| --- | --- | --- |
| Phase 0: Inventory | **Done** (`38410ae`) | `MIGRATION_INVENTORY.md` + `MIGRATION_PROGRESS.md` |
| Phase 1: Foundation & Models | **Done** | 34 models, integrity helpers, ESLint rule, replica-set tests passing |
| Phase 2: Auth & Accounts | Next | Needs SMTP provider confirmation for prod (mock/mail catcher for dev/test) |
| Phase 3: Features (1–6) | Pending | Server + browser queries + RPCs + triggers moved together |
| Phase 4: Realtime & Storage | Pending | Needs Cloudinary 10 MB vs 16 MB + PDF delivery + Redis confirmations |
| Phase 5: Cleanup | Pending | Ask before deleting `supabase/` |
