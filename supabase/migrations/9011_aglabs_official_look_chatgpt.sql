-- ============================================================
-- AG LABS 9011 — official assistant look, ChatGPT sign-in
-- ============================================================
-- 1. The speech bubble in indigo is the official look. The column
--    defaults change and assistants still on the old default (blue
--    squircle, never customised) move to it. redeem_invitation() treats
--    both defaults as disposable: upstream's definition (047) plus the
--    lines marked AG LABS, as in 9004; src/aglabs/assistant/
--    migrations.test.ts checks the latest AG LABS copy against upstream.
-- 2. AI provider "chatgpt": the account's ChatGPT Plus/Pro subscription,
--    signed in with a device code (src/aglabs/ai/chatgpt.ts). The OAuth
--    credential is stored encrypted in ai_configs.api_key, like a key.
-- 3. aglabs_ai_oauth_leases: one token refresh at a time per account, so
--    two requests never spend the same single-use refresh token.
-- ============================================================

ALTER TABLE aglabs_assistant ALTER COLUMN shape SET DEFAULT 'bubble';
ALTER TABLE aglabs_assistant ALTER COLUMN color SET DEFAULT '#6366F1';

UPDATE aglabs_assistant
SET shape = 'bubble', color = '#6366F1'
WHERE shape = 'squircle' AND upper(color) = '#2F6FED';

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
    -- AG LABS: onboarding answers or a customised assistant count as data;
    -- a row with only default values (today's or the earlier ones) is disposable.
    UNION ALL SELECT 1 FROM aglabs_assistant WHERE account_id = v_old_account_id
      AND (coalesce(btrim(business_summary), '') <> '' OR cardinality(goals) > 0
           OR name <> 'Tom' OR eyes <> 'oval'
           OR (shape, upper(color)) NOT IN (('bubble', '#6366F1'), ('squircle', '#2F6FED'))) -- /AG LABS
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

ALTER TABLE ai_configs DROP CONSTRAINT IF EXISTS ai_configs_provider_check;
ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_provider_check
  CHECK (provider IN ('openai', 'anthropic', 'openai_compatible', 'chatgpt'));

ALTER TABLE ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_provider_check;
ALTER TABLE ai_usage_log
  ADD CONSTRAINT ai_usage_log_provider_check
  CHECK (provider IN ('openai', 'anthropic', 'openai_compatible', 'chatgpt'));

CREATE TABLE IF NOT EXISTS aglabs_ai_oauth_leases (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  lease_until TIMESTAMPTZ NOT NULL
);
ALTER TABLE aglabs_ai_oauth_leases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aglabs_ai_oauth_leases FROM anon, authenticated;

-- True when the caller now holds the account's refresh lease; null when
-- another request holds an unexpired one.
CREATE OR REPLACE FUNCTION public.aglabs_ai_oauth_lease(p_account_id UUID, p_seconds INT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO aglabs_ai_oauth_leases AS l (account_id, lease_until)
  VALUES (p_account_id, now() + make_interval(secs => greatest(1, least(p_seconds, 120))))
  ON CONFLICT (account_id) DO UPDATE SET lease_until = EXCLUDED.lease_until
    WHERE l.lease_until < now()
  RETURNING true;
$$;

REVOKE ALL ON FUNCTION public.aglabs_ai_oauth_lease(UUID, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aglabs_ai_oauth_lease(UUID, INT) TO service_role;
