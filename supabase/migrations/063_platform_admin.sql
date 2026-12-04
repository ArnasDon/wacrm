-- ============================================================
-- 063_platform_admin
--
-- Platform administration for whoever runs this deployment (the
-- reseller), above and apart from each client account's own
-- owner / admin / agent / viewer roles.
--
--   1. platform_admins — one row per platform administrator (auth
--      user). Rows are added by hand in the SQL editor:
--        INSERT INTO platform_admins (user_id)
--        SELECT id FROM auth.users WHERE email = 'you@example.com';
--      A signed-in user may read only their own row (that is how the
--      app knows to show the Platform link); nobody can write through
--      the API.
--   2. accounts.suspended_at / suspended_reason / suspended_by.
--   3. is_account_member() now answers false for a suspended account.
--      Every RLS policy goes through it, so a suspended account's members
--      can no longer read or change anything, including the accounts row.
--      Server code running with the service role checks suspended_at
--      itself (webhook dispatch, automations, flows, public API).
--   4. my_account_suspension() — lets a member of a suspended account
--      learn that it is suspended (and why), which RLS now hides.
--   5. platform_list_accounts() — one row per client account with its
--      owner, team size, contacts, conversations, last activity and
--      WhatsApp connection. EXECUTE is granted to service_role only; the
--      /api/platform routes call it after checking platform_admins.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Platform administrators
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS platform_admins (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE platform_admins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_admins_select_self ON platform_admins;
CREATE POLICY platform_admins_select_self ON platform_admins FOR SELECT
  USING (user_id = auth.uid());

-- ------------------------------------------------------------
-- 2. Suspension columns
-- ------------------------------------------------------------
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS suspended_reason TEXT,
  ADD COLUMN IF NOT EXISTS suspended_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

COMMENT ON COLUMN accounts.suspended_at IS
  'Set by a platform admin. While set, members lose all access (is_account_member answers false).';

-- ------------------------------------------------------------
-- 3. Membership helper: suspended accounts have no members
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION is_account_member(
  target_account_id UUID,
  min_role account_role_enum DEFAULT 'viewer'
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    JOIN accounts a ON a.id = p.account_id
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND a.suspended_at IS NULL
      AND CASE p.account_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
        >=
          CASE min_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
  );
$$;

ALTER FUNCTION is_account_member(UUID, account_role_enum) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION is_account_member(UUID, account_role_enum) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 4. Caller's own suspension state
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION my_account_suspension()
RETURNS TABLE (suspended_at TIMESTAMPTZ, suspended_reason TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT a.suspended_at, a.suspended_reason
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = auth.uid()
    AND a.suspended_at IS NOT NULL
  LIMIT 1;
$$;

ALTER FUNCTION my_account_suspension() OWNER TO postgres;
REVOKE ALL ON FUNCTION my_account_suspension() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION my_account_suspension() TO authenticated, service_role;

-- ------------------------------------------------------------
-- 5. Client list for the platform admin page
-- ------------------------------------------------------------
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
    COUNT(*) OVER ()
  FROM filtered f
  LEFT JOIN LATERAL (
    SELECT p.full_name FROM profiles p WHERE p.user_id = f.owner_user_id LIMIT 1
  ) owner_profile ON TRUE
  LEFT JOIN whatsapp_config w ON w.account_id = f.id
  ORDER BY f.created_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)
  OFFSET GREATEST(COALESCE(p_offset, 0), 0);
$$;

ALTER FUNCTION platform_list_accounts(TEXT, INTEGER, INTEGER) OWNER TO postgres;
REVOKE ALL ON FUNCTION platform_list_accounts(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION platform_list_accounts(TEXT, INTEGER, INTEGER) TO service_role;
