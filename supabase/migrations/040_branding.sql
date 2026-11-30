-- ============================================================
-- 040_branding
--
-- Per-account branding foundation (Phase 0). No visual change yet —
-- this only widens `accounts` with nullable branding columns so
-- later phases can persist org name, logos, favicon, primary color,
-- theme and mode defaults per tenant.
--
-- Follows the `default_currency` precedent (migration 021):
--   - additive, nullable columns (so existing rows stay NULL and
--     the app behaves identically to before)
--   - no RLS change — the existing `accounts_update` policy (017)
--     already restricts writes to admin+, which is exactly who
--     should edit branding
--   - CHECK constraints mirror server-side validators
--     (`src/lib/brand.ts`) so bad values are rejected at the DB
--     even if a client bypasses JS validation
--
-- Idempotent — safe to re-run.
-- ============================================================

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS brand_name TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS brand_logo_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS brand_logo_dark_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS brand_favicon_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS brand_primary TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS brand_theme_id TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS brand_mode TEXT DEFAULT NULL;

-- brand_primary: free-form accent — either oklch(...) or #RRGGBB.
-- NULL passes CHECK (Postgres CHECK is not violated by NULL).
ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_brand_primary_format;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_brand_primary_format
  CHECK (brand_primary IS NULL OR brand_primary ~ '^oklch\(.*\)$|^#[0-9a-fA-F]{6}$');

-- brand_theme_id: must be one of the catalog in src/lib/themes.ts
-- (THEME_IDS). NULL means "use device/localStorage default".
ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_brand_theme_id_valid;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_brand_theme_id_valid
  CHECK (brand_theme_id IS NULL OR brand_theme_id IN ('violet', 'emerald', 'cobalt', 'amber', 'rose'));

-- brand_mode: light / dark. NULL means "use device default".
ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_brand_mode_valid;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_brand_mode_valid
  CHECK (brand_mode IS NULL OR brand_mode IN ('light', 'dark'));
