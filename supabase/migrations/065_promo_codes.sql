-- ============================================================
-- 065_promo_codes
--
-- Promotional codes: a percentage off one payment (20%, 50%, 100%, ...).
--
--   promo_codes        — the codes the platform admin creates. Each has
--                        a percentage and says who may use it:
--                          'new'      — first subscription only (sign-up)
--                          'renewal'  — paying for a next cycle only
--                          'both'     — either
--                        plus an optional plan restriction, a cap on
--                        total uses and an expiry date.
--   promo_redemptions  — one row per account that used a code. A
--                        workspace can use a given code once, ever: a
--                        code discounts exactly one payment.
--
-- The functions that check, quote and redeem codes are in 066.
--
-- Idempotent — safe to re-run, including over an earlier draft of this
-- migration (its duration columns are dropped).
-- ============================================================

CREATE TABLE IF NOT EXISTS promo_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Stored upper-case; matched by upper(trim(input)).
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{3,32}$'),
  description TEXT,
  percent_off INTEGER NOT NULL CHECK (percent_off BETWEEN 1 AND 100),
  applies_to TEXT NOT NULL DEFAULT 'both',
  -- NULL = valid for every plan.
  plan_ids UUID[],
  max_redemptions INTEGER CHECK (max_redemptions IS NULL OR max_redemptions >= 1),
  redemption_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- From an earlier draft: codes discounted several periods. Now every
-- code covers one payment and says whether it is for sign-ups or
-- renewals.
ALTER TABLE promo_codes
  ADD COLUMN IF NOT EXISTS applies_to TEXT NOT NULL DEFAULT 'both';
ALTER TABLE promo_codes DROP CONSTRAINT IF EXISTS promo_codes_applies_to_check;
ALTER TABLE promo_codes ADD CONSTRAINT promo_codes_applies_to_check
  CHECK (applies_to IN ('new', 'renewal', 'both'));
ALTER TABLE promo_codes DROP CONSTRAINT IF EXISTS promo_codes_check;
ALTER TABLE promo_codes DROP COLUMN IF EXISTS duration;
ALTER TABLE promo_codes DROP COLUMN IF EXISTS duration_periods;
ALTER TABLE account_billing DROP COLUMN IF EXISTS promo_redemption_id;

CREATE TABLE IF NOT EXISTS promo_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  promo_code_id UUID NOT NULL REFERENCES promo_codes(id) ON DELETE RESTRICT,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  plan_id UUID REFERENCES billing_plans(id) ON DELETE SET NULL,
  percent_off INTEGER NOT NULL,
  -- 'new' (first subscription) or 'renewal'.
  stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'renewal')),
  redeemed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (promo_code_id, account_id)
);

ALTER TABLE promo_redemptions
  ADD COLUMN IF NOT EXISTS stage TEXT NOT NULL DEFAULT 'new';
ALTER TABLE promo_redemptions DROP COLUMN IF EXISTS periods_remaining;

CREATE INDEX IF NOT EXISTS idx_promo_redemptions_code ON promo_redemptions (promo_code_id);

-- Members may read their own redemptions; codes themselves are never
-- readable through the API, so they can't be listed or guessed.
ALTER TABLE promo_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE promo_redemptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS promo_redemptions_select ON promo_redemptions;
CREATE POLICY promo_redemptions_select ON promo_redemptions FOR SELECT
  USING (is_account_member(account_id));

-- Functions from the earlier draft; 066 defines their replacements.
DROP FUNCTION IF EXISTS billing_quote(UUID, UUID, TEXT);
DROP FUNCTION IF EXISTS billing_promo_check(TEXT, UUID, UUID);
DROP FUNCTION IF EXISTS billing_assign_plan(UUID, UUID, BOOLEAN, UUID, TEXT);
