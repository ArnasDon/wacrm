-- ============================================================
-- 066_billing_cycles
--
-- Paid sign-up, renewal windows, grace periods and gateway payments.
--
-- Plans
--   A plan (e.g. "Growth") now has a price for each billing period —
--   1, 3, 6 and 12 months — in INR and USD. NULL = that period is not
--   offered. The client picks the plan and the period.
--
-- Sign-up
--   A new workspace must pay for a plan (or use a 100% code) before it
--   can use the CRM. The payment goes through a gateway (Razorpay for
--   now) and is recorded in `payments`. The platform admin's own
--   workspace is exempt from billing.
--
-- Renewal window — paying for the next cycle is possible only in the
-- last days of the current one:
--     1 month: 5 days   3 months: 10   6 months: 15   12 months: 30
--   A client can also cancel: the plan then simply ends at the end of
--   the period, with no renewal, grace or wallet charge.
--
-- When a period ends (billing_renew_due(), run by /api/billing/cron)
--   1. If the wallet covers the full price of the period, it is
--      debited and the plan renews (unless the admin turned off
--      auto-renew for the account).
--   2. Otherwise the plan enters a grace period (the CRM keeps
--      working) and the client gets a WhatsApp message with a link to
--      pay:  1 month: 2 days   3 months: 3   6 months: 7   12 months: 10
--   3. When the grace period ends, the wallet buys the longest period
--      it can afford, up to the plan's own (e.g. on a 6-month plan:
--      3 months, else 1 month), extending the plan from its old end.
--   4. If it can't, but holds more than ₹5 ($0.10), the grace period is
--      extended once:  1 month: +1 day  3: +2  6: +3  12: +5
--   5. Otherwise the plan expires and the workspace is suspended until
--      the client pays. Stored data, the WhatsApp connection and
--      incoming messages are kept.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Columns and tables
-- ------------------------------------------------------------
ALTER TABLE billing_plans
  ADD COLUMN IF NOT EXISTS price_1m_inr NUMERIC(12, 2) CHECK (price_1m_inr >= 0),
  ADD COLUMN IF NOT EXISTS price_1m_usd NUMERIC(12, 2) CHECK (price_1m_usd >= 0),
  ADD COLUMN IF NOT EXISTS price_3m_inr NUMERIC(12, 2) CHECK (price_3m_inr >= 0),
  ADD COLUMN IF NOT EXISTS price_3m_usd NUMERIC(12, 2) CHECK (price_3m_usd >= 0),
  ADD COLUMN IF NOT EXISTS price_6m_inr NUMERIC(12, 2) CHECK (price_6m_inr >= 0),
  ADD COLUMN IF NOT EXISTS price_6m_usd NUMERIC(12, 2) CHECK (price_6m_usd >= 0),
  ADD COLUMN IF NOT EXISTS price_12m_inr NUMERIC(12, 2) CHECK (price_12m_inr >= 0),
  ADD COLUMN IF NOT EXISTS price_12m_usd NUMERIC(12, 2) CHECK (price_12m_usd >= 0);

-- Carry each existing plan's single price over to its period (only for
-- plans that have no per-period price yet, so a re-run changes nothing).
UPDATE billing_plans SET
  price_1m_inr = CASE WHEN billing_period = 'monthly' THEN price_inr END,
  price_1m_usd = CASE WHEN billing_period = 'monthly' THEN price_usd END,
  price_3m_inr = CASE WHEN billing_period = 'quarterly' THEN price_inr END,
  price_3m_usd = CASE WHEN billing_period = 'quarterly' THEN price_usd END,
  price_12m_inr = CASE WHEN billing_period = 'yearly' THEN price_inr END,
  price_12m_usd = CASE WHEN billing_period = 'yearly' THEN price_usd END
WHERE COALESCE(price_1m_inr, price_1m_usd, price_3m_inr, price_3m_usd,
               price_6m_inr, price_6m_usd, price_12m_inr, price_12m_usd) IS NULL;

COMMENT ON COLUMN billing_plans.price_inr IS 'Superseded by price_<n>m_inr (066).';
COMMENT ON COLUMN billing_plans.price_usd IS 'Superseded by price_<n>m_usd (066).';
COMMENT ON COLUMN billing_plans.billing_period IS 'Superseded by account_billing.billing_period (066).';

ALTER TABLE account_billing
  ADD COLUMN IF NOT EXISTS billing_period TEXT,
  ADD COLUMN IF NOT EXISTS grace_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS grace_extended BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS first_subscribed_at TIMESTAMPTZ,
  -- The period end a reminder / grace notice was last sent for, so each
  -- goes out once per cycle.
  ADD COLUMN IF NOT EXISTS reminder_sent_for TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS grace_notice_sent_for TIMESTAMPTZ;

ALTER TABLE account_billing DROP CONSTRAINT IF EXISTS account_billing_billing_period_check;
ALTER TABLE account_billing ADD CONSTRAINT account_billing_billing_period_check
  CHECK (billing_period IS NULL OR billing_period IN ('monthly', 'quarterly', 'half_yearly', 'yearly'));
ALTER TABLE account_billing DROP CONSTRAINT IF EXISTS account_billing_plan_status_check;
ALTER TABLE account_billing ADD CONSTRAINT account_billing_plan_status_check
  CHECK (plan_status IN ('none', 'active', 'grace', 'expired'));

UPDATE account_billing ab
   SET billing_period = bp.billing_period
  FROM billing_plans bp
 WHERE bp.id = ab.plan_id AND ab.billing_period IS NULL;
UPDATE account_billing
   SET first_subscribed_at = COALESCE(current_period_start, NOW())
 WHERE plan_id IS NOT NULL AND first_subscribed_at IS NULL;

DROP INDEX IF EXISTS idx_account_billing_due;
CREATE INDEX IF NOT EXISTS idx_account_billing_cycle
  ON account_billing (current_period_end) WHERE plan_status IN ('active', 'grace');

-- The number renewal reminders and pay links go to (WhatsApp, E.164
-- digits). Asked for on the plan screen at sign-up.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS billing_phone TEXT;

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- 'subscribe' (first plan, or a new plan after none) or 'renew'.
  purpose TEXT NOT NULL CHECK (purpose IN ('subscribe', 'renew')),
  plan_id UUID REFERENCES billing_plans(id) ON DELETE SET NULL,
  plan_name TEXT,
  billing_period TEXT NOT NULL
    CHECK (billing_period IN ('monthly', 'quarterly', 'half_yearly', 'yearly')),
  currency TEXT NOT NULL CHECK (currency IN ('INR', 'USD')),
  price NUMERIC(12, 2) NOT NULL,
  discount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  promo_code_id UUID REFERENCES promo_codes(id) ON DELETE SET NULL,
  promo_code TEXT,
  percent_off INTEGER,
  -- 'razorpay', or 'free' when a code made it cost nothing.
  provider TEXT NOT NULL,
  provider_order_id TEXT UNIQUE,
  provider_payment_id TEXT,
  status TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'paid', 'failed')),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_payments_account ON payments (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_paid ON payments (paid_at) WHERE status = 'paid';

ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payments_select ON payments;
CREATE POLICY payments_select ON payments FOR SELECT
  USING (is_account_member(account_id, 'admin'));

-- ------------------------------------------------------------
-- 2. Period rules
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION billing_period_months(p_period TEXT)
RETURNS INTEGER LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_period
    WHEN 'quarterly' THEN 3 WHEN 'half_yearly' THEN 6 WHEN 'yearly' THEN 12 ELSE 1 END;
$$;

CREATE OR REPLACE FUNCTION billing_period_interval(p_period TEXT)
RETURNS INTERVAL LANGUAGE sql IMMUTABLE AS $$
  SELECT make_interval(months => billing_period_months(p_period));
$$;

-- Days before the period ends from which the next cycle can be paid.
CREATE OR REPLACE FUNCTION billing_renew_window_days(p_period TEXT)
RETURNS INTEGER LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE billing_period_months(p_period) WHEN 3 THEN 10 WHEN 6 THEN 15 WHEN 12 THEN 30 ELSE 5 END;
$$;

CREATE OR REPLACE FUNCTION billing_grace_days(p_period TEXT)
RETURNS INTEGER LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE billing_period_months(p_period) WHEN 3 THEN 3 WHEN 6 THEN 7 WHEN 12 THEN 10 ELSE 2 END;
$$;

CREATE OR REPLACE FUNCTION billing_grace_extra_days(p_period TEXT)
RETURNS INTEGER LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE billing_period_months(p_period) WHEN 3 THEN 2 WHEN 6 THEN 3 WHEN 12 THEN 5 ELSE 1 END;
$$;

-- A wallet above this earns the one-off grace extension.
CREATE OR REPLACE FUNCTION billing_wallet_floor(p_currency TEXT)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_currency = 'USD' THEN 0.10 ELSE 5 END::NUMERIC;
$$;

CREATE OR REPLACE FUNCTION billing_period_for_months(p_months INTEGER)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_months WHEN 3 THEN 'quarterly' WHEN 6 THEN 'half_yearly' WHEN 12 THEN 'yearly' ELSE 'monthly' END;
$$;

-- The plan's price for a period in a currency; NULL when not offered.
CREATE OR REPLACE FUNCTION billing_period_price(p billing_plans, p_period TEXT, p_currency TEXT)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE billing_period_months(p_period)
    WHEN 3 THEN CASE WHEN p_currency = 'USD' THEN p.price_3m_usd ELSE p.price_3m_inr END
    WHEN 6 THEN CASE WHEN p_currency = 'USD' THEN p.price_6m_usd ELSE p.price_6m_inr END
    WHEN 12 THEN CASE WHEN p_currency = 'USD' THEN p.price_12m_usd ELSE p.price_12m_inr END
    ELSE CASE WHEN p_currency = 'USD' THEN p.price_1m_usd ELSE p.price_1m_inr END
  END;
$$;

CREATE OR REPLACE FUNCTION billing_discounted(p_price NUMERIC, p_percent INTEGER)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_percent IS NULL OR p_percent <= 0 THEN p_price
              ELSE round(p_price * (100 - LEAST(p_percent, 100)) / 100.0, 2) END;
$$;

-- The platform admin's own workspaces are never billed.
CREATE OR REPLACE FUNCTION billing_is_exempt(p_account_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM accounts a JOIN platform_admins pa ON pa.user_id = a.owner_user_id
     WHERE a.id = p_account_id
  );
$$;

-- ------------------------------------------------------------
-- 3. Codes and quotes
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS billing_promo_check(TEXT, UUID, UUID, TEXT);
CREATE FUNCTION billing_promo_check(p_code TEXT, p_plan_id UUID, p_account_id UUID, p_stage TEXT)
RETURNS TABLE (ok BOOLEAN, reason TEXT, promo_id UUID, promo_code TEXT, percent_off INTEGER)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_promo promo_codes%ROWTYPE;
BEGIN
  SELECT * INTO v_promo FROM promo_codes WHERE code = upper(btrim(coalesce(p_code, '')));
  IF NOT FOUND OR NOT v_promo.is_active THEN
    RETURN QUERY SELECT FALSE, 'not_found', NULL::UUID, NULL::TEXT, NULL::INTEGER; RETURN;
  END IF;
  IF v_promo.expires_at IS NOT NULL AND v_promo.expires_at <= NOW() THEN
    RETURN QUERY SELECT FALSE, 'expired', v_promo.id, NULL::TEXT, NULL::INTEGER; RETURN;
  END IF;
  IF v_promo.max_redemptions IS NOT NULL AND v_promo.redemption_count >= v_promo.max_redemptions THEN
    RETURN QUERY SELECT FALSE, 'used_up', v_promo.id, NULL::TEXT, NULL::INTEGER; RETURN;
  END IF;
  IF v_promo.applies_to = 'new' AND p_stage <> 'new' THEN
    RETURN QUERY SELECT FALSE, 'new_only', v_promo.id, NULL::TEXT, NULL::INTEGER; RETURN;
  END IF;
  IF v_promo.applies_to = 'renewal' AND p_stage <> 'renewal' THEN
    RETURN QUERY SELECT FALSE, 'renewal_only', v_promo.id, NULL::TEXT, NULL::INTEGER; RETURN;
  END IF;
  IF v_promo.plan_ids IS NOT NULL AND NOT (p_plan_id = ANY (v_promo.plan_ids)) THEN
    RETURN QUERY SELECT FALSE, 'not_for_plan', v_promo.id, NULL::TEXT, NULL::INTEGER; RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM promo_redemptions r
              WHERE r.promo_code_id = v_promo.id AND r.account_id = p_account_id) THEN
    RETURN QUERY SELECT FALSE, 'already_used', v_promo.id, NULL::TEXT, NULL::INTEGER; RETURN;
  END IF;
  RETURN QUERY SELECT TRUE, NULL::TEXT, v_promo.id, v_promo.code, v_promo.percent_off;
END;
$$;

-- What paying for (plan, period) costs this account now, with a code.
-- mode: 'subscribe' (no plan) or 'renew' (active in its window, in
-- grace, or expired). stage: 'new' until the first plan, then
-- 'renewal' — it decides which codes apply.
DROP FUNCTION IF EXISTS billing_quote(UUID, UUID, TEXT, TEXT);
CREATE FUNCTION billing_quote(p_account_id UUID, p_plan_id UUID, p_period TEXT, p_code TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b account_billing%ROWTYPE;
  v_plan billing_plans%ROWTYPE;
  v_currency TEXT := 'INR';
  v_status TEXT := 'none';
  v_mode TEXT;
  v_stage TEXT := 'new';
  v_price NUMERIC;
  v_opens TIMESTAMPTZ;
  v_check RECORD;
  v_base JSONB;
BEGIN
  SELECT * INTO v_b FROM account_billing WHERE account_id = p_account_id;
  IF FOUND THEN
    v_currency := v_b.currency;
    v_status := v_b.plan_status;
    IF v_b.first_subscribed_at IS NOT NULL THEN v_stage := 'renewal'; END IF;
  END IF;

  IF p_period IS NULL OR p_period NOT IN ('monthly', 'quarterly', 'half_yearly', 'yearly') THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'period_not_offered');
  END IF;
  SELECT * INTO v_plan FROM billing_plans WHERE id = p_plan_id AND is_active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'plan_not_found');
  END IF;
  v_price := billing_period_price(v_plan, p_period, v_currency);
  IF v_price IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'period_not_offered');
  END IF;

  IF v_status = 'none' THEN
    v_mode := 'subscribe';
  ELSE
    v_mode := 'renew';
    IF v_status = 'active' THEN
      v_opens := v_b.current_period_end
        - make_interval(days => billing_renew_window_days(coalesce(v_b.billing_period, 'monthly')));
      IF NOW() < v_opens THEN
        RETURN jsonb_build_object('ok', FALSE, 'reason', 'renew_not_open', 'opens_at', v_opens);
      END IF;
    END IF;
  END IF;

  v_base := jsonb_build_object('mode', v_mode, 'stage', v_stage, 'currency', v_currency,
    'plan_name', v_plan.name, 'period', p_period, 'price', v_price);

  IF p_code IS NULL OR btrim(p_code) = '' THEN
    RETURN v_base || jsonb_build_object('ok', TRUE, 'discount', 0, 'total', v_price);
  END IF;

  SELECT * INTO v_check FROM billing_promo_check(p_code, p_plan_id, p_account_id, v_stage);
  IF NOT v_check.ok THEN
    RETURN v_base || jsonb_build_object('ok', FALSE, 'reason', 'promo_' || v_check.reason,
      'discount', 0, 'total', v_price);
  END IF;
  RETURN v_base || jsonb_build_object(
    'ok', TRUE,
    'promo_id', v_check.promo_id,
    'promo_code', v_check.promo_code,
    'percent_off', v_check.percent_off,
    'discount', v_price - billing_discounted(v_price, v_check.percent_off),
    'total', billing_discounted(v_price, v_check.percent_off)
  );
END;
$$;

-- ------------------------------------------------------------
-- 4. Starting or extending a period
-- ------------------------------------------------------------
-- Put the account on (plan, period). A renewal continues from the old
-- end (so grace days are part of the paid cycle); a lapsed plan, or
-- p_start_now, starts today.
DROP FUNCTION IF EXISTS billing_apply_period(UUID, UUID, TEXT, BOOLEAN);
CREATE FUNCTION billing_apply_period(p_account_id UUID, p_plan_id UUID, p_period TEXT, p_start_now BOOLEAN)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b account_billing%ROWTYPE;
  v_start TIMESTAMPTZ := NOW();
  v_end TIMESTAMPTZ;
BEGIN
  INSERT INTO account_billing (account_id) VALUES (p_account_id) ON CONFLICT (account_id) DO NOTHING;
  SELECT * INTO v_b FROM account_billing WHERE account_id = p_account_id FOR UPDATE;

  IF NOT p_start_now AND v_b.plan_status IN ('active', 'grace') AND v_b.current_period_end IS NOT NULL THEN
    v_start := v_b.current_period_end;
  END IF;
  IF v_start + billing_period_interval(p_period) <= NOW() THEN
    v_start := NOW();
  END IF;
  v_end := v_start + billing_period_interval(p_period);

  UPDATE account_billing
     SET plan_id = p_plan_id,
         billing_period = p_period,
         plan_status = 'active',
         current_period_start = v_start,
         current_period_end = v_end,
         grace_until = NULL,
         grace_extended = FALSE,
         cancel_at_period_end = FALSE,
         first_subscribed_at = COALESCE(first_subscribed_at, NOW()),
         updated_at = NOW()
   WHERE account_id = p_account_id;
  PERFORM billing_lift_suspension(p_account_id);
  RETURN v_end;
END;
$$;

CREATE OR REPLACE FUNCTION billing_record_redemption(
  p_promo_id UUID, p_account_id UUID, p_plan_id UUID, p_percent INTEGER, p_stage TEXT, p_user UUID
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF p_promo_id IS NULL THEN RETURN; END IF;
  INSERT INTO promo_redemptions (promo_code_id, account_id, plan_id, percent_off, stage, redeemed_by)
  VALUES (p_promo_id, p_account_id, p_plan_id, p_percent, p_stage, p_user)
  ON CONFLICT (promo_code_id, account_id) DO NOTHING;
  IF FOUND THEN
    UPDATE promo_codes SET redemption_count = redemption_count + 1, updated_at = NOW()
     WHERE id = p_promo_id;
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 5. Gateway payments
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS billing_complete_payment(UUID, TEXT);
CREATE FUNCTION billing_complete_payment(p_payment_id UUID, p_provider_payment_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_pay payments%ROWTYPE;
  v_end TIMESTAMPTZ;
BEGIN
  SELECT * INTO v_pay FROM payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'not_found');
  END IF;
  IF v_pay.status = 'paid' THEN
    RETURN jsonb_build_object('ok', TRUE, 'already', TRUE);
  END IF;
  IF v_pay.status <> 'created' THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'not_pending');
  END IF;

  UPDATE payments
     SET status = 'paid', paid_at = NOW(), provider_payment_id = p_provider_payment_id
   WHERE id = p_payment_id;

  PERFORM billing_record_redemption(
    v_pay.promo_code_id, v_pay.account_id, v_pay.plan_id, v_pay.percent_off,
    CASE WHEN EXISTS (SELECT 1 FROM account_billing
                       WHERE account_id = v_pay.account_id AND first_subscribed_at IS NOT NULL)
         THEN 'renewal' ELSE 'new' END,
    v_pay.created_by);
  v_end := billing_apply_period(v_pay.account_id, v_pay.plan_id, v_pay.billing_period, FALSE);
  RETURN jsonb_build_object('ok', TRUE, 'period_end', v_end);
END;
$$;

-- Create a payment for (plan, period, code). Free (100% code or a
-- zero price) completes at once; otherwise the caller opens a gateway
-- order for `amount` and later calls billing_complete_payment().
DROP FUNCTION IF EXISTS billing_create_payment(UUID, UUID, TEXT, TEXT, UUID, TEXT);
CREATE FUNCTION billing_create_payment(
  p_account_id UUID, p_plan_id UUID, p_period TEXT, p_code TEXT, p_user UUID, p_provider TEXT
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_q JSONB;
  v_id UUID;
  v_amount NUMERIC;
  v_done JSONB;
BEGIN
  INSERT INTO account_billing (account_id) VALUES (p_account_id) ON CONFLICT (account_id) DO NOTHING;
  PERFORM 1 FROM account_billing WHERE account_id = p_account_id FOR UPDATE;

  v_q := billing_quote(p_account_id, p_plan_id, p_period, p_code);
  IF NOT (v_q->>'ok')::BOOLEAN THEN
    RETURN v_q;
  END IF;
  v_amount := (v_q->>'total')::NUMERIC;

  INSERT INTO payments (account_id, purpose, plan_id, plan_name, billing_period, currency,
                        price, discount, amount, promo_code_id, promo_code, percent_off,
                        provider, created_by)
  VALUES (p_account_id, v_q->>'mode', p_plan_id, v_q->>'plan_name', p_period, v_q->>'currency',
          (v_q->>'price')::NUMERIC, (v_q->>'discount')::NUMERIC, v_amount,
          (v_q->>'promo_id')::UUID, v_q->>'promo_code', (v_q->>'percent_off')::INTEGER,
          CASE WHEN v_amount = 0 THEN 'free' ELSE p_provider END, p_user)
  RETURNING id INTO v_id;

  IF v_amount = 0 THEN
    v_done := billing_complete_payment(v_id, NULL);
    RETURN v_q || jsonb_build_object('payment_id', v_id, 'status', 'paid',
      'period_end', v_done->'period_end');
  END IF;
  RETURN v_q || jsonb_build_object('payment_id', v_id, 'status', 'created');
END;
$$;

-- ------------------------------------------------------------
-- 6. Admin: assign a plan (optionally charging the wallet)
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS billing_assign_plan(UUID, UUID, BOOLEAN, UUID);
DROP FUNCTION IF EXISTS billing_assign_plan(UUID, UUID, TEXT, BOOLEAN, UUID, TEXT);
CREATE FUNCTION billing_assign_plan(
  p_account_id UUID,
  p_plan_id UUID,
  p_period TEXT,
  p_charge BOOLEAN,
  p_admin UUID,
  p_code TEXT DEFAULT NULL
)
RETURNS TABLE (ok BOOLEAN, reason TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_b account_billing%ROWTYPE;
  v_plan billing_plans%ROWTYPE;
  v_price NUMERIC;
  v_stage TEXT;
  v_check RECORD;
  v_res RECORD;
  v_has_code BOOLEAN := p_code IS NOT NULL AND btrim(p_code) <> '';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM accounts WHERE id = p_account_id) THEN
    RETURN QUERY SELECT FALSE, 'account_not_found'; RETURN;
  END IF;
  INSERT INTO account_billing (account_id) VALUES (p_account_id) ON CONFLICT (account_id) DO NOTHING;
  SELECT * INTO v_b FROM account_billing WHERE account_id = p_account_id FOR UPDATE;

  IF p_plan_id IS NULL THEN
    UPDATE account_billing
       SET plan_id = NULL, plan_status = 'none', billing_period = NULL,
           current_period_start = NULL, current_period_end = NULL,
           grace_until = NULL, grace_extended = FALSE, cancel_at_period_end = FALSE,
           updated_at = NOW()
     WHERE account_id = p_account_id;
    PERFORM billing_lift_suspension(p_account_id);
    RETURN QUERY SELECT TRUE, NULL::TEXT; RETURN;
  END IF;

  SELECT * INTO v_plan FROM billing_plans WHERE id = p_plan_id;
  IF NOT FOUND OR NOT v_plan.is_active THEN
    RETURN QUERY SELECT FALSE, 'plan_not_found'; RETURN;
  END IF;
  v_price := billing_period_price(v_plan, p_period, v_b.currency);
  IF v_price IS NULL THEN
    RETURN QUERY SELECT FALSE, 'period_not_offered'; RETURN;
  END IF;
  v_stage := CASE WHEN v_b.first_subscribed_at IS NULL THEN 'new' ELSE 'renewal' END;

  IF v_has_code THEN
    PERFORM 1 FROM promo_codes WHERE code = upper(btrim(p_code)) FOR UPDATE;
    SELECT * INTO v_check FROM billing_promo_check(p_code, p_plan_id, p_account_id, v_stage);
    IF NOT v_check.ok THEN
      RETURN QUERY SELECT FALSE, 'promo_' || v_check.reason; RETURN;
    END IF;
    v_price := billing_discounted(v_price, v_check.percent_off);
  END IF;

  IF p_charge AND v_price > 0 THEN
    SELECT * INTO v_res FROM billing_wallet_apply(
      p_account_id, -v_price, 'subscription',
      'Plan: ' || v_plan.name || ' (' || billing_period_months(p_period) || ' mo)'
        || CASE WHEN v_has_code THEN ' — code ' || v_check.promo_code || ', '
             || v_check.percent_off || '% off' ELSE '' END,
      v_plan.id::TEXT, p_admin, FALSE, NULL);
    IF NOT v_res.ok THEN
      RETURN QUERY SELECT FALSE, 'insufficient_balance'; RETURN;
    END IF;
  END IF;

  IF v_has_code THEN
    PERFORM billing_record_redemption(v_check.promo_id, p_account_id, p_plan_id,
      v_check.percent_off, v_stage, p_admin);
  END IF;
  PERFORM billing_apply_period(p_account_id, p_plan_id, p_period, TRUE);
  RETURN QUERY SELECT TRUE, NULL::TEXT;
END;
$$;

-- ------------------------------------------------------------
-- 7. The daily cycle
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS billing_renew_due();
CREATE FUNCTION billing_renew_due()
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r RECORD;
  v_plan billing_plans%ROWTYPE;
  v_period TEXT;
  v_status TEXT;
  v_grace TIMESTAMPTZ;
  v_price NUMERIC;
  v_months INTEGER;
  v_rung INTEGER;
  v_rung_period TEXT;
  v_res RECORD;
  v_done BOOLEAN;
  v_start TIMESTAMPTZ;
  v_counts JSONB := jsonb_build_object('renewed', 0, 'wallet_extended', 0, 'grace_started', 0,
    'grace_extended', 0, 'expired', 0, 'cancelled', 0, 'reminders', 0);
  v_notices JSONB := '[]'::JSONB;
BEGIN
  FOR r IN
    SELECT ab.*, a.name AS account_name, a.billing_phone
      FROM account_billing ab
      JOIN accounts a ON a.id = ab.account_id
     WHERE ab.plan_status IN ('active', 'grace')
       AND ab.plan_id IS NOT NULL
       AND NOT billing_is_exempt(ab.account_id)
       AND (
         (ab.plan_status = 'grace' AND ab.grace_until <= NOW())
         OR (ab.plan_status = 'active' AND ab.current_period_end
               - make_interval(days => billing_renew_window_days(coalesce(ab.billing_period, 'monthly'))) <= NOW())
       )
     ORDER BY ab.current_period_end
     LIMIT 500
     FOR UPDATE OF ab SKIP LOCKED
  LOOP
    SELECT * INTO v_plan FROM billing_plans WHERE id = r.plan_id;
    v_period := coalesce(r.billing_period, 'monthly');
    v_months := billing_period_months(v_period);
    v_status := r.plan_status;
    v_grace := r.grace_until;

    -- In the renewal window, before the end: one reminder per cycle.
    IF v_status = 'active' AND r.current_period_end > NOW() THEN
      IF NOT r.cancel_at_period_end AND r.reminder_sent_for IS DISTINCT FROM r.current_period_end THEN
        UPDATE account_billing SET reminder_sent_for = r.current_period_end WHERE account_id = r.account_id;
        v_notices := v_notices || jsonb_build_array(jsonb_build_object(
          'kind', 'renewal_due', 'account_id', r.account_id, 'phone', r.billing_phone,
          'business', r.account_name, 'plan', v_plan.name, 'date', r.current_period_end));
        v_counts := jsonb_set(v_counts, '{reminders}', to_jsonb((v_counts->>'reminders')::INT + 1));
      END IF;
      CONTINUE;
    END IF;

    v_done := FALSE;

    IF v_status = 'active' THEN
      -- Cancelled by the client: the plan just ends.
      IF r.cancel_at_period_end THEN
        UPDATE account_billing SET plan_status = 'expired', updated_at = NOW()
         WHERE account_id = r.account_id;
        UPDATE accounts
           SET suspended_at = NOW(), suspended_reason = 'Subscription cancelled',
               suspended_by = NULL, suspended_for_billing = TRUE
         WHERE id = r.account_id AND suspended_at IS NULL;
        v_counts := jsonb_set(v_counts, '{cancelled}', to_jsonb((v_counts->>'cancelled')::INT + 1));
        CONTINUE;
      END IF;

      -- 1. The wallet covers the full period: renew now.
      v_price := billing_period_price(v_plan, v_period, r.currency);
      IF r.auto_renew AND v_plan.is_active AND v_price IS NOT NULL AND r.wallet_balance >= v_price THEN
        IF v_price > 0 THEN
          SELECT * INTO v_res FROM billing_wallet_apply(r.account_id, -v_price, 'subscription',
            'Renewal from wallet: ' || v_plan.name || ' (' || v_months || ' mo)',
            v_plan.id::TEXT, NULL, FALSE, NULL);
          v_done := v_res.ok;
        ELSE
          v_done := TRUE;
        END IF;
        IF v_done THEN
          PERFORM billing_apply_period(r.account_id, v_plan.id, v_period, FALSE);
          v_counts := jsonb_set(v_counts, '{renewed}', to_jsonb((v_counts->>'renewed')::INT + 1));
          CONTINUE;
        END IF;
      END IF;

      -- 2. Grace period, and a pay link.
      v_grace := r.current_period_end + make_interval(days => billing_grace_days(v_period));
      UPDATE account_billing
         SET plan_status = 'grace', grace_until = v_grace, grace_extended = FALSE,
             grace_notice_sent_for = r.current_period_end, updated_at = NOW()
       WHERE account_id = r.account_id;
      IF r.grace_notice_sent_for IS DISTINCT FROM r.current_period_end THEN
        v_notices := v_notices || jsonb_build_array(jsonb_build_object(
          'kind', 'grace', 'account_id', r.account_id, 'phone', r.billing_phone,
          'business', r.account_name, 'plan', v_plan.name, 'date', v_grace));
      END IF;
      v_counts := jsonb_set(v_counts, '{grace_started}', to_jsonb((v_counts->>'grace_started')::INT + 1));
      v_status := 'grace';
      IF v_grace > NOW() THEN CONTINUE; END IF;
    END IF;

    -- 3. Grace over: the wallet buys the longest period it can, up to
    --    the plan's own, extending from the old end.
    IF r.auto_renew AND v_plan.is_active THEN
      FOREACH v_rung IN ARRAY ARRAY[12, 6, 3, 1] LOOP
        CONTINUE WHEN v_rung > v_months;
        v_rung_period := billing_period_for_months(v_rung);
        v_price := billing_period_price(v_plan, v_rung_period, r.currency);
        CONTINUE WHEN v_price IS NULL OR r.wallet_balance < v_price;
        IF v_price > 0 THEN
          SELECT * INTO v_res FROM billing_wallet_apply(r.account_id, -v_price, 'subscription',
            'Extended from wallet: ' || v_plan.name || ' (' || v_rung || ' mo)',
            v_plan.id::TEXT, NULL, FALSE, NULL);
          CONTINUE WHEN NOT v_res.ok;
        END IF;
        v_start := r.current_period_end;
        IF v_start + make_interval(months => v_rung) <= NOW() THEN v_start := NOW(); END IF;
        UPDATE account_billing
           SET plan_status = 'active',
               current_period_start = v_start,
               current_period_end = v_start + make_interval(months => v_rung),
               grace_until = NULL, grace_extended = FALSE, updated_at = NOW()
         WHERE account_id = r.account_id;
        PERFORM billing_lift_suspension(r.account_id);
        v_done := TRUE;
        EXIT;
      END LOOP;
      IF v_done THEN
        v_counts := jsonb_set(v_counts, '{wallet_extended}', to_jsonb((v_counts->>'wallet_extended')::INT + 1));
        CONTINUE;
      END IF;
    END IF;

    -- 4. A little money left: one extension of the grace period.
    IF NOT r.grace_extended AND r.wallet_balance > billing_wallet_floor(r.currency) THEN
      UPDATE account_billing
         SET grace_until = v_grace + make_interval(days => billing_grace_extra_days(v_period)),
             grace_extended = TRUE, updated_at = NOW()
       WHERE account_id = r.account_id;
      v_counts := jsonb_set(v_counts, '{grace_extended}', to_jsonb((v_counts->>'grace_extended')::INT + 1));
      CONTINUE;
    END IF;

    -- 5. Expire and suspend until the client pays.
    UPDATE account_billing
       SET plan_status = 'expired', grace_until = NULL, updated_at = NOW()
     WHERE account_id = r.account_id;
    UPDATE accounts
       SET suspended_at = NOW(), suspended_reason = 'Plan expired: ' || v_plan.name,
           suspended_by = NULL, suspended_for_billing = TRUE
     WHERE id = r.account_id AND suspended_at IS NULL;
    v_counts := jsonb_set(v_counts, '{expired}', to_jsonb((v_counts->>'expired')::INT + 1));
  END LOOP;

  RETURN v_counts || jsonb_build_object('notices', v_notices);
END;
$$;

-- ------------------------------------------------------------
-- 8. Template messages are metered during grace too
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS billing_charge_message(UUID, TEXT, TEXT);
CREATE FUNCTION billing_charge_message(
  p_account_id UUID,
  p_category TEXT,
  p_reference TEXT DEFAULT NULL
)
RETURNS TABLE (ok BOOLEAN, charged NUMERIC, transaction_id UUID, balance NUMERIC)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_billing account_billing%ROWTYPE;
  v_plan billing_plans%ROWTYPE;
  v_cat TEXT := lower(coalesce(p_category, 'marketing'));
  v_price NUMERIC;
  v_res RECORD;
BEGIN
  SELECT * INTO v_billing FROM account_billing WHERE account_id = p_account_id;
  -- No billing row, no plan, or not active / in grace: not metered.
  IF NOT FOUND OR v_billing.plan_id IS NULL OR v_billing.plan_status NOT IN ('active', 'grace') THEN
    RETURN QUERY SELECT TRUE, 0::NUMERIC, NULL::UUID, NULL::NUMERIC;
    RETURN;
  END IF;

  SELECT * INTO v_plan FROM billing_plans WHERE id = v_billing.plan_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT TRUE, 0::NUMERIC, NULL::UUID, NULL::NUMERIC;
    RETURN;
  END IF;

  v_price := CASE
    WHEN v_cat = 'utility' THEN
      CASE WHEN v_billing.currency = 'USD' THEN v_plan.msg_utility_usd ELSE v_plan.msg_utility_inr END
    WHEN v_cat = 'authentication' THEN
      CASE WHEN v_billing.currency = 'USD' THEN v_plan.msg_authentication_usd ELSE v_plan.msg_authentication_inr END
    ELSE
      CASE WHEN v_billing.currency = 'USD' THEN v_plan.msg_marketing_usd ELSE v_plan.msg_marketing_inr END
  END;

  IF v_price <= 0 THEN
    RETURN QUERY SELECT TRUE, 0::NUMERIC, NULL::UUID, v_billing.wallet_balance;
    RETURN;
  END IF;

  SELECT * INTO v_res FROM billing_wallet_apply(
    p_account_id, -v_price, 'message',
    initcap(v_cat) || ' template message', p_reference, NULL, FALSE, NULL
  );
  RETURN QUERY SELECT v_res.ok, CASE WHEN v_res.ok THEN v_price ELSE 0 END,
    v_res.transaction_id, v_res.balance;
END;
$$;

-- ------------------------------------------------------------
-- 9. Admin dashboard: gateway payments are revenue
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS platform_overview(INTEGER);
CREATE FUNCTION platform_overview(p_days INTEGER DEFAULT 30)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_days INTEGER := LEAST(GREATEST(COALESCE(p_days, 30), 7), 365);
  v_since DATE := (NOW() AT TIME ZONE 'UTC')::DATE - (v_days - 1);
  v_result JSONB;
BEGIN
  WITH days AS (
    SELECT d::DATE AS day
      FROM generate_series(v_since, (NOW() AT TIME ZONE 'UTC')::DATE, INTERVAL '1 day') d
  ),
  signups AS (
    SELECT (created_at AT TIME ZONE 'UTC')::DATE AS day, COUNT(*) AS n
      FROM accounts
     WHERE created_at >= v_since
     GROUP BY 1
  ),
  msgs AS (
    SELECT (created_at AT TIME ZONE 'UTC')::DATE AS day,
           COUNT(*) FILTER (WHERE sender_type = 'customer') AS incoming,
           COUNT(*) FILTER (WHERE sender_type <> 'customer') AS outgoing
      FROM messages
     WHERE created_at >= v_since
     GROUP BY 1
  ),
  series AS (
    SELECT jsonb_agg(jsonb_build_object(
             'day', to_char(days.day, 'YYYY-MM-DD'),
             'signups', COALESCE(signups.n, 0),
             'incoming', COALESCE(msgs.incoming, 0),
             'outgoing', COALESCE(msgs.outgoing, 0)
           ) ORDER BY days.day) AS s
      FROM days
      LEFT JOIN signups ON signups.day = days.day
      LEFT JOIN msgs ON msgs.day = days.day
  ),
  money AS (
    SELECT currency, SUM(revenue) AS revenue, SUM(topups) AS topups
      FROM (
        SELECT currency,
               SUM(-amount) FILTER (WHERE kind IN ('subscription', 'message', 'refund')) AS revenue,
               SUM(amount) FILTER (WHERE kind = 'topup') AS topups
          FROM wallet_transactions
         WHERE created_at >= v_since
         GROUP BY currency
        UNION ALL
        -- Plans paid through the payment gateway (066).
        SELECT currency, SUM(amount), 0
          FROM payments
         WHERE status = 'paid' AND paid_at >= v_since
         GROUP BY currency
      ) m
     GROUP BY currency
  ),
  wallets AS (
    SELECT currency, SUM(wallet_balance) AS balance
      FROM account_billing
     GROUP BY currency
  )
  SELECT jsonb_build_object(
    'days', v_days,
    'since', to_char(v_since, 'YYYY-MM-DD'),
    'accounts', jsonb_build_object(
      'total', (SELECT COUNT(*) FROM accounts),
      'new_7d', (SELECT COUNT(*) FROM accounts WHERE created_at >= NOW() - INTERVAL '7 days'),
      'new_30d', (SELECT COUNT(*) FROM accounts WHERE created_at >= NOW() - INTERVAL '30 days'),
      'new_prev_30d', (SELECT COUNT(*) FROM accounts
                        WHERE created_at >= NOW() - INTERVAL '60 days'
                          AND created_at < NOW() - INTERVAL '30 days'),
      'suspended', (SELECT COUNT(*) FROM accounts WHERE suspended_at IS NOT NULL),
      'whatsapp_connected', (SELECT COUNT(DISTINCT account_id) FROM whatsapp_config WHERE status = 'connected'),
      'plan_active', (SELECT COUNT(*) FROM account_billing WHERE plan_status = 'active'),
      'plan_expired', (SELECT COUNT(*) FROM account_billing WHERE plan_status = 'expired'),
      'plan_grace', (SELECT COUNT(*) FROM account_billing WHERE plan_status = 'grace'),
      'renewing_7d', (SELECT COUNT(*) FROM account_billing
                       WHERE plan_status = 'active'
                         AND current_period_end < NOW() + INTERVAL '7 days')
    ),
    'messages', jsonb_build_object(
      'incoming', (SELECT COALESCE(SUM((e->>'incoming')::BIGINT), 0) FROM series, jsonb_array_elements(series.s) e),
      'outgoing', (SELECT COALESCE(SUM((e->>'outgoing')::BIGINT), 0) FROM series, jsonb_array_elements(series.s) e)
    ),
    'money', jsonb_build_object(
      'INR', jsonb_build_object(
        'revenue', COALESCE((SELECT revenue FROM money WHERE currency = 'INR'), 0),
        'topups', COALESCE((SELECT topups FROM money WHERE currency = 'INR'), 0),
        'wallets', COALESCE((SELECT balance FROM wallets WHERE currency = 'INR'), 0)
      ),
      'USD', jsonb_build_object(
        'revenue', COALESCE((SELECT revenue FROM money WHERE currency = 'USD'), 0),
        'topups', COALESCE((SELECT topups FROM money WHERE currency = 'USD'), 0),
        'wallets', COALESCE((SELECT balance FROM wallets WHERE currency = 'USD'), 0)
      )
    ),
    'series', COALESCE((SELECT s FROM series), '[]'::JSONB)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

-- ------------------------------------------------------------
-- 10. Client detail gains the cycle fields
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS platform_account_detail(UUID);
CREATE FUNCTION platform_account_detail(p_account_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'account', jsonb_build_object(
      'id', a.id,
      'name', a.name,
      'logo_url', a.logo_url,
      'created_at', a.created_at,
      'suspended_at', a.suspended_at,
      'suspended_reason', a.suspended_reason,
      'suspended_for_billing', a.suspended_for_billing
    ),
    'owner', (
      SELECT jsonb_build_object(
        'user_id', u.id, 'email', u.email, 'name', p.full_name,
        'last_sign_in_at', u.last_sign_in_at
      )
      FROM auth.users u
      LEFT JOIN profiles p ON p.user_id = u.id
      WHERE u.id = a.owner_user_id
    ),
    'members', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'user_id', p.user_id, 'name', p.full_name, 'email', u.email,
        'role', p.account_role, 'joined_at', p.created_at,
        'last_sign_in_at', u.last_sign_in_at
      ) ORDER BY p.created_at)
      FROM profiles p
      LEFT JOIN auth.users u ON u.id = p.user_id
      WHERE p.account_id = a.id
    ), '[]'::JSONB),
    'whatsapp', (
      SELECT jsonb_build_object(
        'status', w.status, 'phone_number_id', w.phone_number_id,
        'waba_id', w.waba_id, 'connection_method', w.connection_method,
        'connected_at', w.connected_at, 'token_expires_at', w.token_expires_at
      )
      FROM whatsapp_config w WHERE w.account_id = a.id LIMIT 1
    ),
    'counts', jsonb_build_object(
      'contacts', (SELECT COUNT(*) FROM contacts c WHERE c.account_id = a.id),
      'conversations', (SELECT COUNT(*) FROM conversations c WHERE c.account_id = a.id),
      'broadcasts', (SELECT COUNT(*) FROM broadcasts b WHERE b.account_id = a.id),
      'automations', (SELECT COUNT(*) FROM automations au WHERE au.account_id = a.id),
      'templates', (SELECT COUNT(*) FROM message_templates mt WHERE mt.account_id = a.id),
      'messages_in_30d', (
        SELECT COUNT(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id
         WHERE c.account_id = a.id AND m.sender_type = 'customer'
           AND m.created_at >= NOW() - INTERVAL '30 days'),
      'messages_out_30d', (
        SELECT COUNT(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id
         WHERE c.account_id = a.id AND m.sender_type <> 'customer'
           AND m.created_at >= NOW() - INTERVAL '30 days'),
      'last_message_at', (
        SELECT MAX(c.last_message_at) FROM conversations c WHERE c.account_id = a.id)
    ),
    'billing', (
      SELECT jsonb_build_object(
        'currency', COALESCE(ab.currency, 'INR'),
        'wallet_balance', COALESCE(ab.wallet_balance, 0),
        'plan_id', ab.plan_id,
        'plan_name', bp.name,
        'plan_status', COALESCE(ab.plan_status, 'none'),
        'current_period_start', ab.current_period_start,
        'current_period_end', ab.current_period_end,
        'auto_renew', COALESCE(ab.auto_renew, TRUE),
        'billing_period', ab.billing_period,
        'grace_until', ab.grace_until,
        'cancel_at_period_end', COALESCE(ab.cancel_at_period_end, FALSE),
        'first_subscribed_at', ab.first_subscribed_at,
        'billing_phone', a.billing_phone,
        'exempt', billing_is_exempt(a.id)
      )
      FROM (SELECT 1) one
      LEFT JOIN account_billing ab ON ab.account_id = a.id
      LEFT JOIN billing_plans bp ON bp.id = ab.plan_id
    )
  )
  FROM accounts a
  WHERE a.id = p_account_id;
$$;

-- ------------------------------------------------------------
-- 11. redeem_invitation: a workspace with payments or code
--     redemptions is not empty. Otherwise identical to 064.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    -- Billing (064): never delete an account that holds money or a plan.
    UNION ALL SELECT 1 FROM account_billing WHERE account_id = v_old_account_id
      AND (plan_id IS NOT NULL OR wallet_balance <> 0)
    UNION ALL SELECT 1 FROM wallet_transactions WHERE account_id = v_old_account_id
    -- Promo codes (065) and gateway payments (066).
    UNION ALL SELECT 1 FROM promo_redemptions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM payments WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;

-- ------------------------------------------------------------
-- 12. Grants: service role only
-- ------------------------------------------------------------
DO $$
DECLARE
  fn TEXT;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'billing_is_exempt(UUID)',
    'billing_promo_check(TEXT, UUID, UUID, TEXT)',
    'billing_quote(UUID, UUID, TEXT, TEXT)',
    'billing_apply_period(UUID, UUID, TEXT, BOOLEAN)',
    'billing_record_redemption(UUID, UUID, UUID, INTEGER, TEXT, UUID)',
    'billing_complete_payment(UUID, TEXT)',
    'billing_create_payment(UUID, UUID, TEXT, TEXT, UUID, TEXT)',
    'billing_assign_plan(UUID, UUID, TEXT, BOOLEAN, UUID, TEXT)',
    'billing_renew_due()',
    'billing_charge_message(UUID, TEXT, TEXT)',
    'platform_overview(INTEGER)',
    'platform_account_detail(UUID)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', fn);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END;
$$;
