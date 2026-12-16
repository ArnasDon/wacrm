DO $$
BEGIN
  IF has_table_privilege('authenticated', 'public.account_invitations', 'UPDATE') THEN
    RAISE EXCEPTION 'authenticated can still UPDATE account_invitations, so a used invite could be reopened';
  END IF;
  IF has_column_privilege('authenticated', 'public.account_invitations'::regclass, 'token_hash', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated can still read account_invitations.token_hash';
  END IF;
  IF NOT has_column_privilege('authenticated', 'public.account_invitations'::regclass, 'role', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated lost read access to the non-secret column account_invitations.role';
  END IF;
  IF has_column_privilege('authenticated', 'public.api_keys'::regclass, 'created_by', 'UPDATE') THEN
    RAISE EXCEPTION 'authenticated can still change who made an API key';
  END IF;
  IF NOT has_column_privilege('authenticated', 'public.api_keys'::regclass, 'revoked_at', 'UPDATE') THEN
    RAISE EXCEPTION 'authenticated can no longer revoke an API key';
  END IF;
END
$$;

BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-4000-8000-000000000061', 'inv-owner@ci.test'),
  ('a0000000-0000-4000-8000-000000000063', 'inv-admin@ci.test');

SELECT set_config('ci.account',
  (SELECT account_id::TEXT FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000061'), true);

SELECT set_config('request.jwt.claims',
  json_build_object('sub', 'a0000000-0000-4000-8000-000000000061', 'role', 'authenticated')::TEXT, true);

DO $$
BEGIN
  INSERT INTO public.account_invitations (account_id, token_hash, role, created_by_user_id, expires_at)
  VALUES (current_setting('ci.account')::UUID, 'hash-legit', 'agent',
          'a0000000-0000-4000-8000-000000000061', NOW() + INTERVAL '7 days');

  INSERT INTO public.account_invitations (account_id, token_hash, role, created_by_user_id, expires_at)
  VALUES (current_setting('ci.account')::UUID, 'hash-year', 'agent',
          'a0000000-0000-4000-8000-000000000061', NOW() + INTERVAL '365 days');

  BEGIN
    INSERT INTO public.account_invitations (account_id, token_hash, role, created_by_user_id, expires_at)
    VALUES (current_setting('ci.account')::UUID, 'hash-null', 'admin', NULL, NOW() + INTERVAL '7 days');
    RAISE EXCEPTION 'a null-maker invitation was allowed to be planted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO public.account_invitations (account_id, token_hash, role, created_by_user_id, expires_at)
    VALUES (current_setting('ci.account')::UUID, 'hash-other', 'admin',
            'a0000000-0000-4000-8000-000000000063', NOW() + INTERVAL '7 days');
    RAISE EXCEPTION 'an invitation attributed to another user was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO public.account_invitations (account_id, token_hash, role, created_by_user_id, expires_at, accepted_at)
    VALUES (current_setting('ci.account')::UUID, 'hash-acc', 'admin',
            'a0000000-0000-4000-8000-000000000061', NOW() + INTERVAL '7 days', NOW());
    RAISE EXCEPTION 'a pre-accepted invitation was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO public.account_invitations (account_id, token_hash, role, created_by_user_id, expires_at)
    VALUES (current_setting('ci.account')::UUID, 'hash-long', 'admin',
            'a0000000-0000-4000-8000-000000000061', NOW() + INTERVAL '400 days');
    RAISE EXCEPTION 'an invitation lasting over a year was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$$;

UPDATE public.profiles
SET account_id = current_setting('ci.account')::UUID, account_role = 'admin'
WHERE user_id = 'a0000000-0000-4000-8000-000000000063';

INSERT INTO public.webhook_endpoints (account_id, created_by, url, secret, is_active)
VALUES (current_setting('ci.account')::UUID, 'a0000000-0000-4000-8000-000000000063',
        'https://hook.example/x', 'v1:enc', true);

DO $$
BEGIN
  BEGIN
    INSERT INTO public.api_keys (account_id, created_by, name, key_prefix, key_hash)
    VALUES (current_setting('ci.account')::UUID, 'a0000000-0000-4000-8000-000000000063',
            'Borrowed name', 'ci_borrowed', 'ci-key-borrowed');
    RAISE EXCEPTION 'an API key was created in another person''s name';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;

SELECT set_config('request.jwt.claims',
  json_build_object('sub', 'a0000000-0000-4000-8000-000000000063', 'role', 'authenticated')::TEXT, true);

INSERT INTO public.api_keys (account_id, created_by, name, key_prefix, key_hash)
VALUES (current_setting('ci.account')::UUID, 'a0000000-0000-4000-8000-000000000063',
        'Admin key', 'ci_admin', 'ci-key-admin');

INSERT INTO public.account_invitations (account_id, token_hash, role, created_by_user_id, expires_at)
VALUES (current_setting('ci.account')::UUID, 'hash-admin', 'admin',
        'a0000000-0000-4000-8000-000000000063', NOW() + INTERVAL '7 days');

SELECT set_config('request.jwt.claims', '', true);

UPDATE public.profiles
SET account_role = 'agent'
WHERE user_id = 'a0000000-0000-4000-8000-000000000063';

DO $$
DECLARE
  v_admin UUID := 'a0000000-0000-4000-8000-000000000063';
BEGIN
  IF EXISTS (SELECT 1 FROM public.webhook_endpoints WHERE created_by = v_admin AND is_active) THEN
    RAISE EXCEPTION 'a demoted admin''s webhook stayed active';
  END IF;
  IF EXISTS (SELECT 1 FROM public.api_keys WHERE created_by = v_admin AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'a demoted admin''s API key still works';
  END IF;
  IF EXISTS (SELECT 1 FROM public.account_invitations WHERE created_by_user_id = v_admin AND accepted_at IS NULL) THEN
    RAISE EXCEPTION 'a demoted admin''s open invitation can still be used';
  END IF;
  IF (SELECT count(*) FROM public.account_invitations WHERE account_id = current_setting('ci.account')::UUID) <> 2 THEN
    RAISE EXCEPTION 'the owner''s invitations must stay when an admin is demoted';
  END IF;

  BEGIN
    UPDATE public.api_keys SET revoked_at = NULL WHERE created_by = v_admin;
    RAISE EXCEPTION 'a stopped API key was switched on again';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;

ROLLBACK;
