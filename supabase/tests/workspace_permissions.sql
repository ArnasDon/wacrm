-- Execute with psql -v ON_ERROR_STOP=1 after all migrations in the isolated database.
BEGIN;

INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('d4000000-0000-4000-8000-000000000001', 'permission-admin@example.invalid', now()),
  ('d4000000-0000-4000-8000-000000000002', 'permission-supervisor@example.invalid', now()),
  ('d4000000-0000-4000-8000-000000000003', 'permission-agent-a@example.invalid', now()),
  ('d4000000-0000-4000-8000-000000000004', 'permission-agent-b@example.invalid', now()),
  ('d4000000-0000-4000-8000-000000000005', 'permission-company-b@example.invalid', now()),
  ('d4000000-0000-4000-8000-000000000006', 'permission-company-a@example.invalid', now());

SELECT set_config('workspace_test.account_a', id::text, true)
FROM public.accounts WHERE owner_user_id = 'd4000000-0000-4000-8000-000000000006';
SELECT set_config('workspace_test.account_b', id::text, true)
FROM public.accounts WHERE owner_user_id = 'd4000000-0000-4000-8000-000000000005';

UPDATE public.profiles SET account_id = current_setting('workspace_test.account_a')::uuid,
  account_role = CASE user_id::text
    WHEN 'd4000000-0000-4000-8000-000000000001' THEN 'admin'::public.account_role_enum
    WHEN 'd4000000-0000-4000-8000-000000000002' THEN 'supervisor'::public.account_role_enum
    ELSE 'agent'::public.account_role_enum END
WHERE user_id IN (
  'd4000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000002',
  'd4000000-0000-4000-8000-000000000003', 'd4000000-0000-4000-8000-000000000004'
);

INSERT INTO public.contacts (id, account_id, user_id, phone)
SELECT fixture.id::uuid, current_setting(fixture.setting)::uuid, fixture.owner::uuid, fixture.phone
FROM (VALUES
  ('d4000000-0000-4000-8000-000000000101', 'workspace_test.account_a', 'd4000000-0000-4000-8000-000000000003', '+15550100001'),
  ('d4000000-0000-4000-8000-000000000102', 'workspace_test.account_a', 'd4000000-0000-4000-8000-000000000004', '+15550100002'),
  ('d4000000-0000-4000-8000-000000000103', 'workspace_test.account_b', 'd4000000-0000-4000-8000-000000000005', '+15550100003')
) fixture(id, setting, owner, phone);

INSERT INTO public.conversations (id, account_id, user_id, contact_id, assigned_agent_id)
SELECT fixture.id::uuid, c.account_id, c.user_id, c.id, c.user_id FROM (VALUES
  ('d4000000-0000-4000-8000-000000000201', 'd4000000-0000-4000-8000-000000000101'),
  ('d4000000-0000-4000-8000-000000000202', 'd4000000-0000-4000-8000-000000000102'),
  ('d4000000-0000-4000-8000-000000000203', 'd4000000-0000-4000-8000-000000000103')
) fixture(id, contact_id)
JOIN public.contacts c ON c.id = fixture.contact_id::uuid;

INSERT INTO public.messages (conversation_id, sender_type, content_text)
VALUES ('d4000000-0000-4000-8000-000000000201', 'customer', 'First agent fixture'),
       ('d4000000-0000-4000-8000-000000000202', 'customer', 'Second agent fixture'),
       ('d4000000-0000-4000-8000-000000000203', 'customer', 'Other tenant fixture');

INSERT INTO public.whatsapp_config (
  account_id, user_id, phone_number_id, access_token, status, webhook_token
) VALUES (
  current_setting('workspace_test.account_a')::uuid, 'd4000000-0000-4000-8000-000000000006',
  '900000000000001', 'local-credential-fixture', 'connected', 'local-permission-fixture'
);

-- Use the same Realtime authorization function that filters WAL updates,
-- keeping the supervisor subscription unchanged through the revocation.
INSERT INTO realtime.subscription (subscription_id, entity, claims) VALUES
  ('d4000000-0000-4000-8000-000000000301', 'public.conversations',
    '{"role":"authenticated","sub":"d4000000-0000-4000-8000-000000000002"}'),
  ('d4000000-0000-4000-8000-000000000302', 'public.conversations',
    '{"role":"authenticated","sub":"d4000000-0000-4000-8000-000000000005"}');

CREATE FUNCTION pg_temp.check_workspace_realtime(supervisor_can_read boolean)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE subscriptions uuid[];
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SELECT r.subscription_ids INTO subscriptions
  FROM realtime.apply_rls(
    '{
      "schema": "public", "table": "conversations", "action": "U",
      "timestamp": "2026-01-01T00:00:00Z",
      "pk": [{"name":"id","type":"uuid"}],
      "columns": [{"name":"id","type":"uuid","value":"d4000000-0000-4000-8000-000000000201"}]
    }'::jsonb,
    1048576
  ) r;
  IF coalesce('d4000000-0000-4000-8000-000000000301'::uuid = ANY(subscriptions), false) <> supervisor_can_read
    OR coalesce('d4000000-0000-4000-8000-000000000302'::uuid = ANY(subscriptions), false)
  THEN RAISE EXCEPTION 'Realtime subscriptions must follow current tenant entitlements';
  END IF;
END;
$$;

SELECT pg_temp.check_workspace_realtime(true);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000002', true);

DO $$
DECLARE a uuid := current_setting('workspace_test.account_a')::uuid;
DECLARE b uuid := current_setting('workspace_test.account_b')::uuid;
BEGIN
  IF (SELECT count(*) FROM public.conversations) <> 2
    OR (SELECT count(DISTINCT assigned_agent_id) FROM public.conversations) <> 2
    OR (SELECT count(*) FROM public.messages) <> 2
  THEN RAISE EXCEPTION 'Supervisor must see both agents in account A only';
  END IF;
  IF NOT public.has_account_permission(a, 'transcripts.export')
    OR public.has_account_permission(a, 'transcripts.delete')
    OR public.has_account_permission(b, 'conversations.read')
    OR public.has_account_permission(a, 'members.manage')
  THEN RAISE EXCEPTION 'Unexpected supervisor defaults';
  END IF;
  IF EXISTS (SELECT 1 FROM public.whatsapp_config)
    OR public.get_whatsapp_connection_status(a) IS DISTINCT FROM 'connected'
    OR public.get_whatsapp_connection_status(b) IS NOT NULL
  THEN RAISE EXCEPTION 'Operational status must reveal no raw WhatsApp configuration';
  END IF;
  BEGIN
    PERFORM public.set_workspace_role_permission(a, 'supervisor', 'members.manage', true);
    RAISE EXCEPTION 'Supervisor must not configure own access';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

SELECT set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000001', true);
SELECT public.set_workspace_role_permission(current_setting('workspace_test.account_a')::uuid, 'supervisor', 'conversations.read', false);
SELECT public.set_workspace_role_permission(current_setting('workspace_test.account_a')::uuid, 'supervisor', 'transcripts.export', false);

-- Delegating member management belongs to the owner.
DO $$
DECLARE a uuid := current_setting('workspace_test.account_a')::uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.get_workspace_permission_settings(a)
    WHERE permission IN ('members.manage', 'contacts.export') AND configurable)
  THEN RAISE EXCEPTION 'An administrator must not be offered owner-only settings';
  END IF;
  PERFORM public.set_workspace_role_permission(a, 'supervisor', 'members.manage', true);
  RAISE EXCEPTION 'An administrator delegated an owner-only permission';
EXCEPTION WHEN insufficient_privilege THEN
  NULL;
END;
$$;
SELECT set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000006', true);
SELECT public.set_workspace_role_permission(current_setting('workspace_test.account_a')::uuid, 'supervisor', 'members.manage', true);

RESET ROLE;
SELECT pg_temp.check_workspace_realtime(false);
SET LOCAL ROLE authenticated;

SELECT set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000002', true);

DO $$
DECLARE a uuid := current_setting('workspace_test.account_a')::uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.conversations) OR EXISTS (SELECT 1 FROM public.messages)
    OR public.has_account_permission(a, 'transcripts.export')
  THEN RAISE EXCEPTION 'A revoked entitlement must affect direct reads and export immediately';
  END IF;
  BEGIN
    PERFORM public.acknowledge_inbox_messages('d4000000-0000-4000-8000-000000000201', '{}'::uuid[]);
    RAISE EXCEPTION 'A revoked entitlement must affect the inbox receipt RPC';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  IF NOT public.can_manage_account_role(a, 'agent')
    OR public.can_manage_account_role(a, 'supervisor')
    OR public.can_manage_account_role(a, 'admin')
    OR public.can_manage_account_role(a, 'owner')
  THEN RAISE EXCEPTION 'Delegation must respect the role ceiling';
  END IF;
END;
$$;

SELECT set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000003', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM public.conversations) <> 2
    OR public.has_account_permission(current_setting('workspace_test.account_a')::uuid, 'transcripts.export')
  THEN RAISE EXCEPTION 'Revoking supervisor access must preserve agent defaults';
  END IF;
END;
$$;

-- Automations run with the service role: the browser role must not write them.
DO $$
BEGIN
  INSERT INTO public.automations (account_id, user_id, name, trigger_type)
    VALUES (current_setting('workspace_test.account_a')::uuid, 'd4000000-0000-4000-8000-000000000001', 'Forged author', 'tag_added');
  RAISE EXCEPTION 'An automation was written without its permission checks';
EXCEPTION WHEN insufficient_privilege THEN
  NULL;
END;
$$;

-- Answers collected by a flow follow the conversation permission.
RESET ROLE;
DO $$
DECLARE a uuid := current_setting('workspace_test.account_a')::uuid; flow uuid; seen integer;
BEGIN
  INSERT INTO public.flows (account_id, user_id, name, trigger_type)
    VALUES (a, 'd4000000-0000-4000-8000-000000000006', 'Fixture', 'keyword') RETURNING id INTO flow;
  INSERT INTO public.flow_runs (account_id, user_id, flow_id, contact_id, conversation_id, vars)
    VALUES (a, 'd4000000-0000-4000-8000-000000000006', flow, 'd4000000-0000-4000-8000-000000000101',
      'd4000000-0000-4000-8000-000000000201', '{"answer":"private"}');
  PERFORM set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000003', true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO seen FROM public.flow_runs;
  IF seen <> 1 THEN RAISE EXCEPTION 'An agent must keep access to flow runs'; END IF;
  PERFORM set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000002', true);
  SELECT count(*) INTO seen FROM public.flow_runs;
  IF seen <> 0 THEN RAISE EXCEPTION 'Flow answers stayed readable after the revocation'; END IF;
  RESET ROLE;
END;
$$;

-- A link from a delegated supervisor dies with the delegation.
DO $$
DECLARE a uuid := current_setting('workspace_test.account_a')::uuid; invite uuid;
BEGIN
  INSERT INTO public.account_invitations (account_id, token_hash, role, created_by_user_id, expires_at)
    VALUES (a, 'permission-fixture', 'agent', 'd4000000-0000-4000-8000-000000000002', now() + interval '1 day') RETURNING id INTO invite;
  DELETE FROM public.workspace_role_permissions WHERE account_id = a AND permission = 'members.manage';
  IF (public.peek_invitation('permission-fixture') ->> 'ok')::boolean THEN
    RAISE EXCEPTION 'The join page accepted a dead invitation';
  END IF;
  BEGIN
    UPDATE public.account_invitations SET accepted_at = now() WHERE id = invite;
    RAISE EXCEPTION 'An invitation outlived the permission of its author';
  EXCEPTION WHEN invalid_parameter_value THEN
    NULL;
  END;
  UPDATE public.account_invitations SET created_by_user_id = 'd4000000-0000-4000-8000-000000000006' WHERE id = invite;
  IF NOT (public.peek_invitation('permission-fixture') ->> 'ok')::boolean THEN
    RAISE EXCEPTION 'A valid invitation was refused';
  END IF;
  UPDATE public.account_invitations SET accepted_at = now() WHERE id = invite;
END;
$$;

ROLLBACK;
