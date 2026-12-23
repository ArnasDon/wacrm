# Migration Progress — Supabase → MongoDB + Mongoose

- **Branch:** `feat/mongodb-mongoose-migration`
- **Plan:** [`MONGODB_MIGRATION_PLAN.md`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/MONGODB_MIGRATION_PLAN.md)
- **Inventory:** [`MIGRATION_INVENTORY.md`](file:///Users/nikhilsingh/Desktop/CELMERY-IT/wacrm/MIGRATION_INVENTORY.md)
- **Assumption:** No live data or real user to keep (linked Supabase project `opfenotxewwqaponkrtv` has 0 of 68 migrations applied).

## Completed

- [x] **Phase 0: Inventory** — Parsed all 68 SQL migrations (`001`–`070`), `src/`, and `scripts/` into `MIGRATION_INVENTORY.md` with planned replacements for:
  - 37 tables (including all columns, defaults, FKs, `ON DELETE`, unique/check constraints, `ALTER TABLE` changes, and 86 indexes)
  - 2 extensions (`uuid-ossp`, `vector`) and 1 enum (`account_role_enum`)
  - 3 storage buckets (`avatars`, `flow-media`, `chat-media`) and 6 `.storage` call sites
  - 45 SQL functions (including all 21 `.rpc()` call sites / 22 RPC names)
  - 27 active triggers
  - 113 active RLS policies (including `storage.objects`) — **flagged discrepancy vs `SUPABASE_README.md`'s 76 count**
  - 122 `GRANT`/`REVOKE` statements
  - 6 realtime publication tables and 7 `.channel()` call sites
  - 42 `.auth.*` calls across 31 files
  - 429 `.from()` calls across 123 files (browser vs server layer)

## Open Questions (Confirm Before Phase 2 / 4)

1. **Cloudinary upload limit:** Free plan caps images and `raw` files at **10 MB** (video 100 MB), while this app currently allows **16 MB**. Upgrade plan or lower limit? *(Do not change limits silently.)*
2. **Cloudinary PDF delivery:** Confirm PDF delivery is enabled on the target Cloudinary account.
3. **Upload request-size limit:** Confirm hosting request body-size limit before choosing API-route upload proxy vs server-signed direct browser upload.
4. **SMTP provider:** Which SMTP service for staging/production? *(Local mail catcher in dev, mock in tests.)*
5. **Realtime scaling:** Single app instance (in-memory SSE bus) or multiple instances (needs Redis pub/sub)?
6. **MongoDB hosting & Search:** MongoDB Atlas vs self-hosted Replica Set + `mongot` (minimum server version check required for Search/Vector Search)?

## Next Step

- **Phase 1: Foundation and models**
  - Set up local MongoDB replica set
  - Install `mongoose` (and `mongodb-memory-server` for dev/tests)
  - Implement `src/lib/db/mongoose.ts`, `src/lib/db/transaction.ts`, ESLint model-import restriction, all 33 app Mongoose schemas + `media_assets` + indexes + index-sync script
  - Write replica-set tests covering rollback, duplicates/partial uniques, cascades/set-null, and cross-account access

## Phase Status

| Phase | Status | Notes |
| --- | --- | --- |
| Phase 0: Inventory | **Done** | Committed `MIGRATION_INVENTORY.md` + `MIGRATION_PROGRESS.md` |
| Phase 1: Foundation & Models | Next | Requires MongoDB replica set (local Docker or memory server) |
| Phase 2: Auth & Accounts | Pending | Needs SMTP provider confirmation for prod (mock/mail catcher for dev/test) |
| Phase 3: Features (1–6) | Pending | Server + browser queries + RPCs + triggers moved together |
| Phase 4: Realtime & Storage | Pending | Needs Cloudinary 10 MB vs 16 MB + PDF delivery + Redis confirmations |
| Phase 5: Cleanup | Pending | Ask before deleting `supabase/` |
