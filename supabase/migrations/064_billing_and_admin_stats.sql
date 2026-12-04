-- ============================================================
-- 064_billing_and_admin_stats
--
-- Plans, subscriptions and a prepaid wallet per client account, plus
-- the statistics behind the platform admin dashboard.
--
--   billing_plans        — the plans the platform admin sells. Each has
--                          a subscription price and per-message prices
--                          (marketing / utility / authentication
--                          templates), in both INR and USD.
--   account_billing      — one row per client account: its wallet
--                          currency (INR or USD, chosen by the admin),
--                          balance, plan, plan status and period.
--   wallet_transactions  — append-only ledger. Every balance change
--                          (top-up, manual deduction, subscription
--                          charge, message charge, refund) is a row.
--
-- Rules:
--   * A client with no plan (plan_status 'none') is never charged and
--     never blocked — nothing changes for an account until the admin
--     assigns it a plan.
--   * With an active plan, each template message is charged from the
--     wallet before it is sent; the send is refused when the balance
--     cannot cover it, and refunded if Meta rejects it.
--   * billing_renew_due(), run daily by /api/billing/cron, renews plans
--     whose period has ended (charging the wallet), or, when it cannot,
--     marks the plan expired and suspends the account
--     (accounts.suspended_for_billing). Renewing the plan by hand
--     reinstates an account that billing suspended; a manual suspension
--     by the admin is never lifted automatically.
--
-- Every write goes through SECURITY DEFINER functions that only the
-- service role may call (the /api/platform and /api/billing routes call
-- them after their own checks). Members of an account can read its
-- billing row and ledger; nobody can write them through the API.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Tables
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS billing_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  description TEXT,
  billing_period TEXT NOT NULL DEFAULT 'monthly'
    CHECK (billing_period IN ('monthly', 'quarterly', 'yearly')),
  price_inr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (price_inr >= 0),
  price_usd NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (price_usd >= 0),
  msg_marketing_inr NUMERIC(10, 4) NOT NULL DEFAULT 0 CHECK (msg_marketing_inr >= 0),
  msg_marketing_usd NUMERIC(10, 4) NOT NULL DEFAULT 0 CHECK (msg_marketing_usd >= 0),
  msg_utility_inr NUMERIC(10, 4) NOT NULL DEFAULT 0 CHECK (msg_utility_inr >= 0),
  msg_utility_usd NUMERIC(10, 4) NOT NULL DEFAULT 0 CHECK (msg_utility_usd >= 0),
  msg_authentication_inr NUMERIC(10, 4) NOT NULL DEFAULT 0 CHECK (msg_authentication_inr >= 0),
  msg_authentication_usd NUMERIC(10, 4) NOT NULL DEFAULT 0 CHECK (msg_authentication_usd >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS account_billing (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency IN ('INR', 'USD')),
  wallet_balance NUMERIC(14, 4) NOT NULL DEFAULT 0,
  plan_id UUID REFERENCES billing_plans(id) ON DELETE SET NULL,
  plan_status TEXT NOT NULL DEFAULT 'none'
    CHECK (plan_status IN ('none', 'active', 'expired')),
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  auto_renew BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_account_billing_due
  ON account_billing (current_period_end) WHERE plan_status = 'active';

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  kind TEXT NOT NULL
    CHECK (kind IN ('topup', 'deduction', 'subscription', 'message', 'refund')),
  -- Signed: positive adds to the wallet, negative takes from it.
  amount NUMERIC(14, 4) NOT NULL,
  balance_after NUMERIC(14, 4) NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('INR', 'USD')),
  description TEXT,
  reference TEXT,
  -- A refund points at the charge it reverses; UNIQUE so a charge can
  -- only ever be refunded once.
  reverses UUID UNIQUE REFERENCES wallet_transactions(id) ON DELETE SET NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_account
  ON wallet_transactions (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_transactions_created
  ON wallet_transactions (created_at);

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS suspended_for_billing BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN accounts.suspended_for_billing IS
  'True when billing_renew_due() suspended the account because its plan expired. Renewing the plan lifts that suspension; a manual one stays.';

-- Platform-wide message counts by day.
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages (created_at);

-- ------------------------------------------------------------
-- 2. Row-level security: members read, nobody writes via the API
-- ------------------------------------------------------------
ALTER TABLE billing_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_billing ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS billing_plans_select ON billing_plans;
CREATE POLICY billing_plans_select ON billing_plans FOR SELECT
  TO authenticated USING (TRUE);

DROP POLICY IF EXISTS account_billing_select ON account_billing;
CREATE POLICY account_billing_select ON account_billing FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS wallet_transactions_select ON wallet_transactions;
CREATE POLICY wallet_transactions_select ON wallet_transactions FOR SELECT
  USING (is_account_member(account_id, 'admin'));

-- ------------------------------------------------------------
-- 3. Helpers
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION billing_period_interval(p_period TEXT)
RETURNS INTERVAL
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_period
    WHEN 'quarterly' THEN INTERVAL '3 months'
    WHEN 'yearly' THEN INTERVAL '1 year'
    ELSE INTERVAL '1 month'
  END;
$$;

CREATE OR REPLACE FUNCTION billing_plan_price(p billing_plans, p_currency TEXT)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE WHEN p_currency = 'USD' THEN p.price_usd ELSE p.price_inr END;
$$;

-- Lift a suspension that billing imposed (never a manual one).
CREATE OR REPLACE FUNCTION billing_lift_suspension(p_account_id UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE accounts
     SET suspended_at = NULL,
         suspended_reason = NULL,
         suspended_by = NULL,
         suspended_for_billing = FALSE
   WHERE id = p_account_id
     AND suspended_for_billing;
$$;

-- ------------------------------------------------------------
-- 4. Wallet ledger: the one place a balance changes
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS billing_wallet_apply(UUID, NUMERIC, TEXT, TEXT, TEXT, UUID, BOOLEAN, UUID);
CREATE FUNCTION billing_wallet_apply(
  p_account_id UUID,
  p_amount NUMERIC,
  p_kind TEXT,
  p_description TEXT DEFAULT NULL,
  p_reference TEXT DEFAULT NULL,
  p_created_by UUID DEFAULT NULL,
  p_allow_negative BOOLEAN DEFAULT FALSE,
  p_reverses UUID DEFAULT NULL
)
RETURNS TABLE (ok BOOLEAN, balance NUMERIC, transaction_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row account_billing%ROWTYPE;
  v_new NUMERIC;
  v_txn UUID;
BEGIN
  IF p_amount IS NULL OR p_amount = 0 THEN
    RAISE EXCEPTION 'amount must be non-zero';
  END IF;

  INSERT INTO account_billing (account_id) VALUES (p_account_id)
    ON CONFLICT (account_id) DO NOTHING;

  SELECT * INTO v_row FROM account_billing
   WHERE account_id = p_account_id
   FOR UPDATE;

  v_new := v_row.wallet_balance + p_amount;
  IF p_amount < 0 AND v_new < 0 AND NOT p_allow_negative THEN
    RETURN QUERY SELECT FALSE, v_row.wallet_balance, NULL::UUID;
    RETURN;
  END IF;

  UPDATE account_billing
     SET wallet_balance = v_new, updated_at = NOW()
   WHERE account_id = p_account_id;

  INSERT INTO wallet_transactions (
    account_id, kind, amount, balance_after, currency,
    description, reference, reverses, created_by
  ) VALUES (
    p_account_id, p_kind, p_amount, v_new, v_row.currency,
    p_description, p_reference, p_reverses, p_created_by
  ) RETURNING id INTO v_txn;

  RETURN QUERY SELECT TRUE, v_new, v_txn;
END;
$$;

-- ------------------------------------------------------------
-- 5. Per-message charge and refund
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
  -- No billing row, no plan, or not active: not metered.
  IF NOT FOUND OR v_billing.plan_id IS NULL OR v_billing.plan_status <> 'active' THEN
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

DROP FUNCTION IF EXISTS billing_refund(UUID, TEXT);
CREATE FUNCTION billing_refund(p_transaction_id UUID, p_description TEXT DEFAULT NULL)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_txn wallet_transactions%ROWTYPE;
BEGIN
  SELECT * INTO v_txn FROM wallet_transactions WHERE id = p_transaction_id;
  IF NOT FOUND OR v_txn.amount >= 0 THEN
    RETURN FALSE;
  END IF;
  IF EXISTS (SELECT 1 FROM wallet_transactions WHERE reverses = p_transaction_id) THEN
    RETURN FALSE;
  END IF;
  PERFORM billing_wallet_apply(
    v_txn.account_id, -v_txn.amount, 'refund',
    coalesce(p_description, 'Refund: ' || coalesce(v_txn.description, v_txn.kind)),
    v_txn.reference, NULL, TRUE, v_txn.id
  );
  RETURN TRUE;
END;
$$;

-- ------------------------------------------------------------
-- 6. Plans: assign / change / remove, and the daily renewal
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS billing_assign_plan(UUID, UUID, BOOLEAN, UUID);
CREATE FUNCTION billing_assign_plan(
  p_account_id UUID,
  p_plan_id UUID,
  p_charge BOOLEAN,
  p_admin UUID
)
RETURNS TABLE (ok BOOLEAN, reason TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_billing account_billing%ROWTYPE;
  v_plan billing_plans%ROWTYPE;
  v_price NUMERIC;
  v_res RECORD;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM accounts WHERE id = p_account_id) THEN
    RETURN QUERY SELECT FALSE, 'account_not_found';
    RETURN;
  END IF;

  INSERT INTO account_billing (account_id) VALUES (p_account_id)
    ON CONFLICT (account_id) DO NOTHING;
  SELECT * INTO v_billing FROM account_billing
   WHERE account_id = p_account_id FOR UPDATE;

  -- Remove the plan: the account goes back to unmetered.
  IF p_plan_id IS NULL THEN
    UPDATE account_billing
       SET plan_id = NULL, plan_status = 'none',
           current_period_start = NULL, current_period_end = NULL,
           updated_at = NOW()
     WHERE account_id = p_account_id;
    PERFORM billing_lift_suspension(p_account_id);
    RETURN QUERY SELECT TRUE, NULL::TEXT;
    RETURN;
  END IF;

  SELECT * INTO v_plan FROM billing_plans WHERE id = p_plan_id;
  IF NOT FOUND OR NOT v_plan.is_active THEN
    RETURN QUERY SELECT FALSE, 'plan_not_found';
    RETURN;
  END IF;

  v_price := billing_plan_price(v_plan, v_billing.currency);
  IF p_charge AND v_price > 0 THEN
    SELECT * INTO v_res FROM billing_wallet_apply(
      p_account_id, -v_price, 'subscription',
      'Plan: ' || v_plan.name, v_plan.id::TEXT, p_admin, FALSE, NULL
    );
    IF NOT v_res.ok THEN
      RETURN QUERY SELECT FALSE, 'insufficient_balance';
      RETURN;
    END IF;
  END IF;

  UPDATE account_billing
     SET plan_id = v_plan.id,
         plan_status = 'active',
         current_period_start = NOW(),
         current_period_end = NOW() + billing_period_interval(v_plan.billing_period),
         updated_at = NOW()
   WHERE account_id = p_account_id;
  PERFORM billing_lift_suspension(p_account_id);

  RETURN QUERY SELECT TRUE, NULL::TEXT;
END;
$$;

DROP FUNCTION IF EXISTS billing_renew_due();
CREATE FUNCTION billing_renew_due()
RETURNS TABLE (renewed INTEGER, expired INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r RECORD;
  v_price NUMERIC;
  v_start TIMESTAMPTZ;
  v_res RECORD;
  v_ok BOOLEAN;
  v_renewed INTEGER := 0;
  v_expired INTEGER := 0;
BEGIN
  FOR r IN
    SELECT ab.account_id, ab.currency, ab.auto_renew, ab.current_period_end,
           p.id AS plan_id, p.name AS plan_name, p.is_active AS plan_active,
           p.billing_period, p.price_inr, p.price_usd
      FROM account_billing ab
      JOIN billing_plans p ON p.id = ab.plan_id
     WHERE ab.plan_status = 'active'
       AND ab.current_period_end <= NOW()
     ORDER BY ab.current_period_end
     LIMIT 500
     FOR UPDATE OF ab SKIP LOCKED
  LOOP
    v_price := CASE WHEN r.currency = 'USD' THEN r.price_usd ELSE r.price_inr END;

    IF r.auto_renew AND r.plan_active THEN
      IF v_price > 0 THEN
        SELECT * INTO v_res FROM billing_wallet_apply(
          r.account_id, -v_price, 'subscription',
          'Renewal: ' || r.plan_name, r.plan_id::TEXT, NULL, FALSE, NULL
        );
        v_ok := v_res.ok;
      ELSE
        v_ok := TRUE;
      END IF;

      IF v_ok THEN
        -- Continue from the old period end, unless the job was down so
        -- long that the next period would already be over.
        v_start := r.current_period_end;
        IF v_start + billing_period_interval(r.billing_period) <= NOW() THEN
          v_start := NOW();
        END IF;
        UPDATE account_billing
           SET current_period_start = v_start,
               current_period_end = v_start + billing_period_interval(r.billing_period),
               updated_at = NOW()
         WHERE account_id = r.account_id;
        v_renewed := v_renewed + 1;
        CONTINUE;
      END IF;
    END IF;

    -- Could not renew: expire the plan and suspend the account.
    UPDATE account_billing
       SET plan_status = 'expired', updated_at = NOW()
     WHERE account_id = r.account_id;
    UPDATE accounts
       SET suspended_at = NOW(),
           suspended_reason = 'Plan expired: ' || r.plan_name,
           suspended_by = NULL,
           suspended_for_billing = TRUE
     WHERE id = r.account_id
       AND suspended_at IS NULL;
    v_expired := v_expired + 1;
  END LOOP;

  RETURN QUERY SELECT v_renewed, v_expired;
END;
$$;

-- ------------------------------------------------------------
-- 7. Admin dashboard statistics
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
    SELECT currency,
           SUM(-amount) FILTER (WHERE kind IN ('subscription', 'message', 'refund')) AS revenue,
           SUM(amount) FILTER (WHERE kind = 'topup') AS topups
      FROM wallet_transactions
     WHERE created_at >= v_since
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
        'auto_renew', COALESCE(ab.auto_renew, TRUE)
      )
      FROM (SELECT 1) one
      LEFT JOIN account_billing ab ON ab.account_id = a.id
      LEFT JOIN billing_plans bp ON bp.id = ab.plan_id
    )
  )
  FROM accounts a
  WHERE a.id = p_account_id;
$$;

-- The client list gains plan and wallet columns.
DROP FUNCTION IF EXISTS platform_list_accounts(TEXT, INTEGER, INTEGER);
CREATE FUNCTION platform_list_accounts(
  p_search TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  account_id UUID,
  name TEXT,
  logo_url TEXT,
  created_at TIMESTAMPTZ,
  suspended_at TIMESTAMPTZ,
  suspended_reason TEXT,
  owner_user_id UUID,
  owner_email TEXT,
  owner_name TEXT,
  owner_last_sign_in_at TIMESTAMPTZ,
  member_count BIGINT,
  contact_count BIGINT,
  conversation_count BIGINT,
  last_message_at TIMESTAMPTZ,
  whatsapp_status TEXT,
  whatsapp_phone_number_id TEXT,
  whatsapp_connection_method TEXT,
  whatsapp_connected_at TIMESTAMPTZ,
  plan_name TEXT,
  plan_status TEXT,
  current_period_end TIMESTAMPTZ,
  currency TEXT,
  wallet_balance NUMERIC,
  total_count BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH filtered AS (
    SELECT a.*, u.email AS u_email, u.last_sign_in_at AS u_last_sign_in_at
    FROM accounts a
    LEFT JOIN auth.users u ON u.id = a.owner_user_id
    WHERE p_search IS NULL
       OR BTRIM(p_search) = ''
       OR a.name ILIKE '%' || BTRIM(p_search) || '%'
       OR u.email ILIKE '%' || BTRIM(p_search) || '%'
  )
  SELECT
    f.id,
    f.name,
    f.logo_url,
    f.created_at,
    f.suspended_at,
    f.suspended_reason,
    f.owner_user_id,
    f.u_email::TEXT,
    owner_profile.full_name,
    f.u_last_sign_in_at,
    (SELECT COUNT(*) FROM profiles p WHERE p.account_id = f.id),
    (SELECT COUNT(*) FROM contacts c WHERE c.account_id = f.id),
    (SELECT COUNT(*) FROM conversations cv WHERE cv.account_id = f.id),
    (SELECT MAX(cv.last_message_at) FROM conversations cv WHERE cv.account_id = f.id),
    w.status,
    w.phone_number_id,
    w.connection_method,
    w.connected_at,
    bp.name,
    COALESCE(ab.plan_status, 'none'),
    ab.current_period_end,
    COALESCE(ab.currency, 'INR'),
    COALESCE(ab.wallet_balance, 0),
    COUNT(*) OVER ()
  FROM filtered f
  LEFT JOIN LATERAL (
    SELECT p.full_name FROM profiles p WHERE p.user_id = f.owner_user_id LIMIT 1
  ) owner_profile ON TRUE
  LEFT JOIN whatsapp_config w ON w.account_id = f.id
  LEFT JOIN account_billing ab ON ab.account_id = f.id
  LEFT JOIN billing_plans bp ON bp.id = ab.plan_id
  ORDER BY f.created_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)
  OFFSET GREATEST(COALESCE(p_offset, 0), 0);
$$;

-- ------------------------------------------------------------
-- 8. Grants: service role only
-- ------------------------------------------------------------
DO $$
DECLARE
  fn TEXT;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'billing_lift_suspension(UUID)',
    'billing_wallet_apply(UUID, NUMERIC, TEXT, TEXT, TEXT, UUID, BOOLEAN, UUID)',
    'billing_charge_message(UUID, TEXT, TEXT)',
    'billing_refund(UUID, TEXT)',
    'billing_assign_plan(UUID, UUID, BOOLEAN, UUID)',
    'billing_renew_due()',
    'platform_overview(INTEGER)',
    'platform_account_detail(UUID)',
    'platform_list_accounts(TEXT, INTEGER, INTEGER)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', fn);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 9. redeem_invitation: a workspace with a wallet, a plan or wallet
--    history is not "empty", so joining another team must not delete
--    it (and its ledger) — same rule as every other account table.
--    Otherwise identical to 047.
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
