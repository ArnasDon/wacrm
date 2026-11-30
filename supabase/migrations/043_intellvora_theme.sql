-- ============================================================
-- 043_intellvora_theme
--
-- Extends the branding CHECK constraint to accept the new
-- INTELLVORA brand theme `intellvora`. Follows migration 040
-- precedent (additive, idempotent).
--
-- Brand palette (INTELLVORA Design System) — Option B:
--   --brand-blue  #1E88E5 → oklch(0.618 0.167 251)  primary
--   --brand-navy  #0A2342 → oklch(0.256 0.066 255)  hover/secondary
--   --brand-gold  #C79A2D → oklch(0.71 0.131 85)    chart-2 accent
--
-- Idempotent — safe to re-run.
-- ============================================================

ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_brand_theme_id_valid;

ALTER TABLE accounts
  ADD CONSTRAINT accounts_brand_theme_id_valid
  CHECK (brand_theme_id IS NULL OR brand_theme_id IN ('violet', 'emerald', 'cobalt', 'amber', 'rose', 'intellvora'));
