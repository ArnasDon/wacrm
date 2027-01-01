DO $$
DECLARE
  secret RECORD;
  sample RECORD;
BEGIN
  FOR secret IN
    SELECT * FROM (VALUES
      ('whatsapp_config', 'access_token'),
      ('whatsapp_config', 'verify_token'),
      ('whatsapp_config', 'app_secret_binding'),
      ('ai_configs', 'api_key'),
      ('ai_configs', 'embeddings_api_key'),
      ('webhook_endpoints', 'secret')
    ) AS s(tbl, col)
  LOOP
    IF has_column_privilege('authenticated', ('public.' || secret.tbl)::regclass, secret.col, 'SELECT') THEN
      RAISE EXCEPTION 'authenticated can read the encrypted column %.%', secret.tbl, secret.col;
    END IF;
  END LOOP;

  FOR sample IN
    SELECT * FROM (VALUES
      ('whatsapp_config', 'status'),
      ('whatsapp_config', 'provider'),
      ('ai_configs', 'is_active'),
      ('webhook_endpoints', 'url')
    ) AS s(tbl, col)
  LOOP
    IF NOT has_column_privilege('authenticated', ('public.' || sample.tbl)::regclass, sample.col, 'SELECT') THEN
      RAISE EXCEPTION 'authenticated lost read access to the non-secret column %.%', sample.tbl, sample.col;
    END IF;
  END LOOP;

  IF has_column_privilege('authenticated', 'public.whatsapp_config', 'provider', 'UPDATE') THEN
    RAISE EXCEPTION 'authenticated can write whatsapp_config.provider';
  END IF;

  IF has_table_privilege('authenticated', 'public.ai_configs', 'INSERT')
     OR has_table_privilege('authenticated', 'public.ai_configs', 'UPDATE') THEN
    RAISE EXCEPTION 'authenticated can still write ai_configs directly, so a pasted ciphertext could be decrypted';
  END IF;

  IF has_table_privilege('authenticated', 'public.webhook_endpoints', 'INSERT')
     OR has_table_privilege('authenticated', 'public.webhook_endpoints', 'UPDATE') THEN
    RAISE EXCEPTION 'authenticated can still write webhook_endpoints directly, so a pasted ciphertext could be decrypted';
  END IF;
END
$$;

BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('c0000000-0000-4000-8000-000000000031', 'secrets-owner@ci.test'),
  ('c0000000-0000-4000-8000-000000000032', 'baileys-owner@ci.test');

SELECT set_config(
  'ci.account',
  (SELECT account_id::TEXT FROM public.profiles WHERE user_id = 'c0000000-0000-4000-8000-000000000031'),
  true
);
SELECT set_config(
  'ci.baileys_account',
  (SELECT account_id::TEXT FROM public.profiles WHERE user_id = 'c0000000-0000-4000-8000-000000000032'),
  true
);

INSERT INTO public.whatsapp_config (account_id, user_id, phone_number_id, waba_id, access_token, verify_token, status)
VALUES (
  current_setting('ci.account')::UUID,
  'c0000000-0000-4000-8000-000000000031',
  '100000000000001', '200000000000001',
  'v1:aa:bb:cc', 'v1:dd:ee:ff', 'connected'
);

-- 075: a Baileys row carries no Meta phone_number_id or access_token.
INSERT INTO public.whatsapp_config (account_id, user_id, provider, status)
VALUES (
  current_setting('ci.baileys_account')::UUID,
  'c0000000-0000-4000-8000-000000000032',
  'baileys', 'disconnected'
);

INSERT INTO public.ai_configs (account_id, created_by, provider, model, api_key)
VALUES (
  current_setting('ci.account')::UUID,
  'c0000000-0000-4000-8000-000000000031',
  'openai', 'gpt-4o', 'v1:jj:kk:ll'
);

CREATE FUNCTION pg_temp.act_as(p_user_id TEXT) RETURNS VOID
LANGUAGE sql
AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_user_id, 'role', 'authenticated')::TEXT, true),
         set_config('role', 'authenticated', true);
$$;

DO $$
DECLARE
  v_account UUID := current_setting('ci.account')::UUID;
  v_owner UUID := 'c0000000-0000-4000-8000-000000000031';
  v_leak TEXT;
BEGIN
  -- 075: the provider CHECK rejects values outside the two providers.
  BEGIN
    UPDATE public.whatsapp_config SET provider = 'bogus' WHERE account_id = v_account;
    RAISE EXCEPTION 'whatsapp_config.provider accepted an unknown value';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  PERFORM pg_temp.act_as(v_owner::TEXT);

  BEGIN
    SELECT access_token INTO v_leak FROM public.whatsapp_config WHERE account_id = v_account;
    RAISE EXCEPTION 'a member read the WhatsApp access token';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    SELECT api_key INTO v_leak FROM public.ai_configs WHERE account_id = v_account;
    RAISE EXCEPTION 'a member read the AI api_key';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  IF (SELECT status FROM public.whatsapp_config WHERE account_id = v_account) <> 'connected' THEN
    RAISE EXCEPTION 'a member can no longer read the non-secret WhatsApp status';
  END IF;

  IF (SELECT provider FROM public.whatsapp_config WHERE account_id = v_account) <> 'cloud_api' THEN
    RAISE EXCEPTION 'whatsapp_config.provider did not default to cloud_api';
  END IF;

  BEGIN
    UPDATE public.whatsapp_config SET provider = 'baileys' WHERE account_id = v_account;
    RAISE EXCEPTION 'a member changed whatsapp_config.provider';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    UPDATE public.ai_configs SET api_key = 'v1:pasted:from:another:tenant' WHERE account_id = v_account;
    RAISE EXCEPTION 'a member planted ciphertext in ai_configs.api_key';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO public.ai_configs (account_id, created_by, provider, model, api_key)
    VALUES (v_account, v_owner, 'openai', 'gpt-4o', 'v1:pasted:from:another:tenant');
    RAISE EXCEPTION 'a member inserted a second ai_configs row with pasted ciphertext';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
       WHEN unique_violation THEN RAISE EXCEPTION 'a member reached the ai_configs insert grant';
  END;

  BEGIN
    INSERT INTO public.webhook_endpoints (account_id, created_by, url, secret, events)
    VALUES (v_account, v_owner, 'https://example.test/hook', 'v1:pasted:from:another:tenant', ARRAY['message.received']);
    RAISE EXCEPTION 'a member planted ciphertext in webhook_endpoints.secret';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- 075: the Baileys row's own member can read its provider (no Meta
  -- secrets exist on that row).
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', 'c0000000-0000-4000-8000-000000000032', 'role', 'authenticated')::TEXT,
    true
  );
  IF (
    SELECT provider FROM public.whatsapp_config
    WHERE account_id = current_setting('ci.baileys_account')::UUID
  ) <> 'baileys' THEN
    RAISE EXCEPTION 'a Baileys member cannot read the provider of their own row';
  END IF;
END;
$$;

ROLLBACK;
