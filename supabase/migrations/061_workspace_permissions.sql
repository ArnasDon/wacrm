-- Tenant-local role overrides. Existing operational defaults are preserved.
CREATE OR REPLACE FUNCTION public.account_role_rank(value public.account_role_enum)
RETURNS integer
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE value
    WHEN 'owner' THEN 5
    WHEN 'admin' THEN 4
    WHEN 'supervisor' THEN 3
    WHEN 'agent' THEN 2
    WHEN 'viewer' THEN 1
    ELSE 0
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_account_member(
  target_account_id uuid,
  min_role public.account_role_enum DEFAULT 'viewer'
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      -- Same order as account_role_rank, inlined: policies run this per row.
      AND CASE p.account_role WHEN 'owner' THEN 5 WHEN 'admin' THEN 4 WHEN 'supervisor' THEN 3
            WHEN 'agent' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END
        >= CASE min_role WHEN 'owner' THEN 5 WHEN 'admin' THEN 4 WHEN 'supervisor' THEN 3
            WHEN 'agent' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END
  );
$$;

CREATE TABLE IF NOT EXISTS public.workspace_permission_rules (
  permission text PRIMARY KEY,
  default_min_role public.account_role_enum NOT NULL,
  grant_min_role public.account_role_enum NOT NULL
);

INSERT INTO public.workspace_permission_rules (permission, default_min_role, grant_min_role)
VALUES
  ('conversations.read', 'viewer', 'viewer'),
  ('conversations.write', 'agent', 'agent'),
  ('contacts.read', 'viewer', 'viewer'),
  ('contacts.write', 'agent', 'agent'),
  ('contacts.export', 'owner', 'supervisor'),
  ('pipeline.read', 'viewer', 'viewer'),
  ('pipeline.write', 'agent', 'agent'),
  ('reports.read', 'viewer', 'viewer'),
  ('members.read', 'viewer', 'viewer'),
  ('members.manage', 'owner', 'supervisor'),
  ('calls.control', 'agent', 'agent'),
  ('calls.read_own', 'agent', 'agent'),
  ('calls.read_team', 'supervisor', 'agent'),
  ('transcripts.read_own', 'agent', 'agent'),
  ('transcripts.read_team', 'supervisor', 'agent'),
  ('transcripts.export', 'supervisor', 'agent'),
  ('transcripts.delete', 'admin', 'admin'),
  ('transcripts.configure', 'admin', 'admin'),
  ('learning.propose', 'agent', 'agent'),
  ('learning.approve', 'admin', 'admin'),
  ('memory.write', 'agent', 'agent')
ON CONFLICT (permission) DO UPDATE SET
  default_min_role = EXCLUDED.default_min_role,
  grant_min_role = EXCLUDED.grant_min_role;

CREATE TABLE IF NOT EXISTS public.workspace_role_permissions (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  role public.account_role_enum NOT NULL CHECK (role <> 'owner'),
  permission text NOT NULL REFERENCES public.workspace_permission_rules(permission),
  allowed boolean NOT NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, role, permission)
);

ALTER TABLE public.workspace_permission_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_role_permissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workspace_permission_rules, public.workspace_role_permissions
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_permission_rules, public.workspace_role_permissions
  TO service_role;

CREATE OR REPLACE FUNCTION public.account_user_has_permission(
  target_account_id uuid, target_user_id uuid, target_permission text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce((
    SELECT public.account_role_rank(p.account_role) >= public.account_role_rank(rule.grant_min_role)
      AND coalesce(o.allowed, public.account_role_rank(p.account_role) >= public.account_role_rank(rule.default_min_role))
    FROM public.profiles p
    JOIN public.workspace_permission_rules rule ON rule.permission = target_permission
    LEFT JOIN public.workspace_role_permissions o
      ON o.account_id = p.account_id AND o.role = p.account_role AND o.permission = rule.permission
    WHERE p.user_id = target_user_id AND p.account_id = target_account_id
  ), false);
$$;

CREATE OR REPLACE FUNCTION public.has_account_permission(
  target_account_id uuid, target_permission text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.account_user_has_permission(target_account_id, auth.uid(), target_permission);
$$;

-- The caller's account, if the permission is live. Inside a scalar subquery the
-- planner resolves it once per query. Calling has_account_permission for every
-- row made a 1,000-chat inbox twenty times slower.
CREATE OR REPLACE FUNCTION public.permitted_account(target_permission text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.account_id FROM public.profiles p
  WHERE p.user_id = auth.uid()
    AND public.account_user_has_permission(p.account_id, p.user_id, target_permission);
$$;
REVOKE ALL ON FUNCTION public.permitted_account(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.permitted_account(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_workspace_permissions(target_account_id uuid)
RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT rule.permission
  FROM public.workspace_permission_rules rule
  WHERE public.has_account_permission(target_account_id, rule.permission);
$$;

CREATE OR REPLACE FUNCTION public.get_workspace_permission_settings(target_account_id uuid)
RETURNS TABLE (
  permission text, role public.account_role_enum, default_allowed boolean,
  override_allowed boolean, configurable boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT rule.permission, roles.role,
    public.account_role_rank(roles.role) >= public.account_role_rank(rule.default_min_role),
    overrides.allowed,
    public.account_role_rank(roles.role) >= public.account_role_rank(rule.grant_min_role)
  FROM public.workspace_permission_rules rule
  CROSS JOIN unnest(enum_range(NULL::public.account_role_enum)) roles(role)
  LEFT JOIN public.workspace_role_permissions overrides
    ON overrides.account_id = target_account_id
    AND overrides.role = roles.role AND overrides.permission = rule.permission
  WHERE roles.role <> 'owner' AND public.is_account_member(target_account_id, 'admin');
$$;

CREATE OR REPLACE FUNCTION public.set_workspace_role_permission(
  target_account_id uuid, target_role public.account_role_enum, target_permission text, target_allowed boolean
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_account_member(target_account_id, 'admin') THEN
    RAISE EXCEPTION 'Permission settings require an administrator' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.workspace_permission_rules rule
    WHERE rule.permission = target_permission
      AND target_role <> 'owner'
      AND public.account_role_rank(target_role) >= public.account_role_rank(rule.grant_min_role)
  ) THEN
    RAISE EXCEPTION 'Invalid permission for the selected role' USING ERRCODE = '22023';
  END IF;
  IF target_allowed IS NULL THEN
    DELETE FROM public.workspace_role_permissions
    WHERE account_id = target_account_id AND role = target_role AND permission = target_permission;
  ELSE
    INSERT INTO public.workspace_role_permissions (account_id, role, permission, allowed, updated_by)
      VALUES (target_account_id, target_role, target_permission, target_allowed, auth.uid())
      ON CONFLICT (account_id, role, permission) DO UPDATE
      SET allowed = EXCLUDED.allowed, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.account_user_has_permission(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.account_user_has_permission(uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.has_account_permission(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_account_permission(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.get_workspace_permissions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_workspace_permissions(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_workspace_permission_settings(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_workspace_permission_settings(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.set_workspace_role_permission(uuid, public.account_role_enum, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_workspace_role_permission(uuid, public.account_role_enum, text, boolean)
  TO authenticated;

-- Restrictive policies intersect the existing role, owner and tenant
-- restrictions. This also covers raw PostgREST and Realtime row visibility.
DO $$
DECLARE
  rule record;
BEGIN
  FOR rule IN SELECT * FROM (VALUES
    ('conversations', 'conversations', 'account_id', true),
    ('messages', 'conversations', '(SELECT account_id FROM public.conversations WHERE id = messages.conversation_id)', true),
    ('message_reactions', 'conversations',
      '(SELECT c.account_id FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id WHERE m.id = message_reactions.message_id)', true),
    ('ai_conversation_summaries', 'conversations',
      '(SELECT account_id FROM public.conversations WHERE id = ai_conversation_summaries.conversation_id)', false),
    ('contacts', 'contacts', 'account_id', true),
    ('contact_notes', 'contacts', 'account_id', true),
    ('contact_tasks', 'contacts', 'account_id', true),
    ('contact_custom_values', 'contacts', '(SELECT account_id FROM public.contacts WHERE id = contact_custom_values.contact_id)', true),
    ('contact_tags', 'contacts', '(SELECT account_id FROM public.contacts WHERE id = contact_tags.contact_id)', true),
    ('pipelines', 'pipeline', 'account_id', true),
    ('pipeline_stages', 'pipeline', '(SELECT account_id FROM public.pipelines WHERE id = pipeline_stages.pipeline_id)', true),
    ('deals', 'pipeline', 'account_id', true),
    ('flow_runs', 'conversations', 'account_id', false),
    ('flow_run_events', 'conversations', '(SELECT account_id FROM public.flow_runs WHERE id = flow_run_events.flow_run_id)', false),
    ('ad_campaigns', 'reports', 'account_id', false),
    ('ad_entities', 'reports', 'account_id', false),
    ('ad_metrics_daily', 'reports', 'account_id', false)
  ) AS rule_entries(tablename, permission_namespace, account_expression, manage_writes)
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS workspace_read ON public.%I', rule.tablename);
    EXECUTE format(
      'CREATE POLICY workspace_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((%s) = (SELECT public.permitted_account(%L)))',
      rule.tablename, rule.account_expression, rule.permission_namespace || '.read'
    );
    IF rule.manage_writes THEN
      EXECUTE format('DROP POLICY IF EXISTS workspace_insert ON public.%I', rule.tablename);
      EXECUTE format('DROP POLICY IF EXISTS workspace_update ON public.%I', rule.tablename);
      EXECUTE format('DROP POLICY IF EXISTS workspace_delete ON public.%I', rule.tablename);
      EXECUTE format(
        'CREATE POLICY workspace_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.has_account_permission(%s, %L) AND public.has_account_permission(%s, %L))',
        rule.tablename, rule.account_expression, rule.permission_namespace || '.read',
        rule.account_expression, rule.permission_namespace || '.write'
      );
      EXECUTE format(
        'CREATE POLICY workspace_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.has_account_permission(%s, %L)) WITH CHECK (public.has_account_permission(%s, %L))',
        rule.tablename, rule.account_expression, rule.permission_namespace || '.write',
        rule.account_expression, rule.permission_namespace || '.write'
      );
      EXECUTE format(
        'CREATE POLICY workspace_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (public.has_account_permission(%s, %L))',
        rule.tablename, rule.account_expression, rule.permission_namespace || '.write'
      );
    END IF;
  END LOOP;
END;
$$;

-- The existing tenant policy already ties each message to the account through
-- its conversation. Repeating that lookup for every row is only cost.
ALTER POLICY workspace_read ON public.messages
  USING ((SELECT public.permitted_account('conversations.read')) IS NOT NULL);

-- Automations run with the service role. Clients write them through the API,
-- which records the real author and checks the permission behind each step.
REVOKE INSERT, UPDATE, DELETE ON public.automations, public.automation_steps FROM anon, authenticated;

-- The inbox acknowledgement RPC runs as its owner and therefore also
-- needs an explicit check against the same action permissions.
CREATE OR REPLACE FUNCTION public.acknowledge_inbox_messages(p_conversation_id uuid, p_message_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.conversations;
BEGIN
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation_id FOR NO KEY UPDATE;
  IF NOT FOUND OR NOT public.has_account_permission(c.account_id, 'conversations.read')
    OR NOT public.has_account_permission(c.account_id, 'conversations.write') THEN
    RAISE EXCEPTION 'Conversation not available for acknowledgement' USING ERRCODE = '42501';
  END IF;
  IF p_message_ids IS NULL OR cardinality(p_message_ids) > 500 OR array_position(p_message_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Expected at most 500 message IDs' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.messages WHERE id = ANY(p_message_ids) AND conversation_id <> p_conversation_id) THEN
    RAISE EXCEPTION 'Message does not belong to conversation' USING ERRCODE = '22023';
  END IF;
  UPDATE public.messages SET inbox_unread = false
    WHERE conversation_id = p_conversation_id AND id = ANY(p_message_ids) AND inbox_unread;
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation_id;
  -- Missing/deleted IDs are terminal too. Retrying an already committed batch
  -- returns the same acknowledgement without touching any row.
  RETURN jsonb_build_object('acknowledged_ids', p_message_ids,
    'conversation_id', c.id, 'unread_count', c.unread_count, 'unread_revision', c.unread_revision);
END $$;
REVOKE ALL ON FUNCTION public.acknowledge_inbox_messages(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acknowledge_inbox_messages(uuid, uuid[]) TO authenticated;


-- Delegation can manage agents and viewers. An account administrator can
-- also manage supervisors when delegated. Owners retain the role ceiling.
CREATE OR REPLACE FUNCTION public.can_manage_account_role(
  target_account_id uuid, target_role public.account_role_enum
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.has_account_permission(target_account_id, 'members.manage')
    AND public.has_account_permission(target_account_id, 'members.read')
    AND target_role <> 'owner'
    AND EXISTS (
      SELECT 1 FROM public.profiles actor
      WHERE actor.user_id = auth.uid()
        AND actor.account_id = target_account_id
        AND public.account_role_rank(actor.account_role) > public.account_role_rank(target_role)
    );
$$;
REVOKE ALL ON FUNCTION public.can_manage_account_role(uuid, public.account_role_enum)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_account_role(uuid, public.account_role_enum)
  TO authenticated;

DROP POLICY IF EXISTS account_invitations_select ON public.account_invitations;
DROP POLICY IF EXISTS account_invitations_modify ON public.account_invitations;
DROP POLICY IF EXISTS account_invitations_insert ON public.account_invitations;
DROP POLICY IF EXISTS account_invitations_delete ON public.account_invitations;
CREATE POLICY account_invitations_select ON public.account_invitations FOR SELECT TO authenticated
  USING (public.can_manage_account_role(account_id, role));
CREATE POLICY account_invitations_insert ON public.account_invitations FOR INSERT TO authenticated
  WITH CHECK (
    public.can_manage_account_role(account_id, role)
    AND created_by_user_id = auth.uid() AND accepted_at IS NULL AND accepted_by_user_id IS NULL
  );
CREATE POLICY account_invitations_delete ON public.account_invitations FOR DELETE TO authenticated
  USING (public.can_manage_account_role(account_id, role) AND accepted_at IS NULL);

-- A pending link stops working when its author can no longer invite that role.
CREATE OR REPLACE FUNCTION public.invitation_author_can_invite(
  p_account uuid, p_author uuid, p_role public.account_role_enum
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.account_user_has_permission(p_account, p_author, 'members.manage')
    AND EXISTS (
      SELECT 1 FROM public.profiles p WHERE p.user_id = p_author AND p.account_id = p_account
        AND public.account_role_rank(p.account_role) > public.account_role_rank(p_role)
    );
$$;
REVOKE ALL ON FUNCTION public.invitation_author_can_invite(uuid, uuid, public.account_role_enum)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_invitation_author() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.invitation_author_can_invite(NEW.account_id, NEW.created_by_user_id, NEW.role) THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_invitation_author() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS check_invitation_author ON public.account_invitations;
CREATE TRIGGER check_invitation_author BEFORE UPDATE OF accepted_at ON public.account_invitations
  FOR EACH ROW WHEN (OLD.accepted_at IS NULL AND NEW.accepted_at IS NOT NULL)
  EXECUTE FUNCTION public.check_invitation_author();

-- The join page and the sign-up that follows it must agree with the redemption,
-- or the guest would end up with a login and no team.
CREATE OR REPLACE FUNCTION public.peek_invitation(p_token_hash text) RETURNS json
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  inv public.account_invitations;
BEGIN
  SELECT * INTO inv FROM public.account_invitations WHERE token_hash = p_token_hash;
  IF NOT FOUND THEN RETURN json_build_object('ok', false, 'reason', 'not_found'); END IF;
  IF inv.accepted_at IS NOT NULL THEN RETURN json_build_object('ok', false, 'reason', 'used'); END IF;
  IF inv.expires_at <= now() THEN RETURN json_build_object('ok', false, 'reason', 'expired'); END IF;
  IF NOT public.invitation_author_can_invite(inv.account_id, inv.created_by_user_id, inv.role) THEN
    RETURN json_build_object('ok', false, 'reason', 'not_found');
  END IF;
  RETURN json_build_object('ok', true, 'role', inv.role, 'expires_at', inv.expires_at,
    'account_name', (SELECT name FROM public.accounts WHERE id = inv.account_id));
END;
$$;

CREATE OR REPLACE FUNCTION public.set_member_role(
  p_user_id UUID,
  p_new_role account_role_enum
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id
  INTO v_caller_account_id
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_account_permission(v_caller_account_id, 'members.manage') THEN
    RAISE EXCEPTION 'Member management is disabled for this role' USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id FOR UPDATE;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.can_manage_account_role(v_caller_account_id, v_target_role)
    OR p_new_role IS NULL
    OR NOT public.can_manage_account_role(v_caller_account_id, p_new_role)
  THEN
    RAISE EXCEPTION 'Target role is outside your authority' USING ERRCODE = '42501';
  END IF;

  UPDATE profiles
  SET account_role = p_new_role
  WHERE user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_account_member(
  p_user_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id
  INTO v_caller_account_id
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_account_permission(v_caller_account_id, 'members.manage') THEN
    RAISE EXCEPTION 'Member management is disabled for this role' USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id FOR UPDATE;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.can_manage_account_role(v_caller_account_id, v_target_role) THEN
    RAISE EXCEPTION 'Target role is outside your authority' USING ERRCODE = '42501';
  END IF;

  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

-- Only owners can access the raw integration row. Operational routes
-- resolve credentials on the server after authorizing their action.
DROP POLICY IF EXISTS whatsapp_config_select ON public.whatsapp_config;
CREATE POLICY whatsapp_config_select ON public.whatsapp_config FOR SELECT TO authenticated
  USING (public.is_account_member(account_id, 'owner'));

CREATE OR REPLACE FUNCTION public.get_whatsapp_connection_status(target_account_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.status::text FROM public.whatsapp_config c
  WHERE c.account_id = target_account_id AND public.is_account_member(c.account_id);
$$;
REVOKE ALL ON FUNCTION public.get_whatsapp_connection_status(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_whatsapp_connection_status(uuid) TO authenticated;

-- Ads reports can see safe metadata. Authenticated clients never need
-- to retrieve a copy of the encrypted integration token.
REVOKE SELECT ON public.ad_accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, account_id, platform, external_id, name, currency, token_expires_at,
  status, last_error, last_synced_at, created_by, created_at, updated_at, timezone
) ON public.ad_accounts TO authenticated;

-- The signed-in member always needs their own profile to resolve the
-- account. Team roster visibility follows its separate permission.
DROP POLICY IF EXISTS workspace_member_read ON public.profiles;
CREATE POLICY workspace_member_read ON public.profiles AS RESTRICTIVE FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.has_account_permission(account_id, 'members.read'));

-- A notification can outlive the access that allowed it to be created.
-- Its original recipient must still belong to the account and retain
-- access to the underlying resource before reading it over API/Realtime.
DROP POLICY IF EXISTS workspace_notification_read ON public.notifications;
CREATE POLICY workspace_notification_read ON public.notifications AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    public.is_account_member(account_id)
    AND CASE
      WHEN type IN ('conversation_assigned', 'ai_handoff', 'incoming_message') THEN
        public.has_account_permission(account_id, 'conversations.read')
      WHEN type = 'deal_assigned' THEN public.has_account_permission(account_id, 'pipeline.read')
      WHEN type = 'missed_call' THEN public.has_account_permission(account_id, 'calls.control')
      WHEN type = 'task_due' THEN public.has_account_permission(account_id, 'contacts.read')
      ELSE true
    END
  );

NOTIFY pgrst, 'reload schema';
