-- ============================================================
-- CRM — WACRM Next, paso 2 de 2: llamadas, permisos, IA, push y posponer
-- Migrations 059 061 062 063 064 065 066 067 068 069, in order.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/wacrm-next-2-main.sql 059 061 062 063 064 065 066 067 068 069
--
-- ANTES DE PEGAR ESTO: leer docs/deploy/wacrm-next.md.
--
--   1. Respaldo hecho y restauracion comprobada.
--   2. wacrm-next-1-role.sql ya aplicado, en una ejecucion APARTE.
--   3. Pegar este archivo ENTERO y ejecutarlo una vez. No por tramos:
--      el editor lo envia como una sola transaccion, y esa es la red de
--      seguridad. Si algo falla, no queda nada aplicado a medias.
--   4. Desplegar el codigo nuevo en cuanto termine.
--
-- NO ES SOLO ADITIVO. Cierra lecturas que la version anterior de la
-- aplicacion (c0fbc4a) hace desde la sesion del usuario: con este SQL
-- aplicado y el codigo viejo en marcha, quien no es owner deja de poder
-- enviar mensajes. La lista completa esta en wacrm-next.md.
--
-- NO ES REEJECUTABLE. Pegarlo dos veces se detiene en la primera
-- comprobacion, sin tocar nada.
-- ============================================================

-- ############################################################
-- ##  COMPROBACIONES PREVIAS (no cambian nada)
-- ############################################################
DO $guard$
BEGIN
  IF to_regclass('public.idx_messages_whatsapp_media_url') IS NULL THEN
    RAISE EXCEPTION 'Falta la 058: aplica antes los bundles pendientes que indique check-applied.sql';
  END IF;
  IF to_regclass('public.workspace_permission_rules') IS NOT NULL
     OR EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'call_sessions' AND column_name = 'phone_number_id') THEN
    RAISE EXCEPTION 'Este bundle ya se aplico en esta base: no hay nada que hacer. Confirmalo con check-applied.sql';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_enum
                 WHERE enumtypid = 'public.account_role_enum'::regtype AND enumlabel = 'supervisor') THEN
    RAISE EXCEPTION 'Falta el rol supervisor: ejecuta antes wacrm-next-1-role.sql, en una ejecucion aparte';
  END IF;
END
$guard$;

-- Si una conversacion larga de la app tiene una tabla ocupada, abandonar
-- a los 10 s en vez de dejar a todos en cola detras de este script.
SELECT set_config('lock_timeout', '10s', true);

-- ############################################################
-- ##  059_call_integrity.sql
-- ############################################################

-- Preserve the line which received the event, even if the company reconnects WhatsApp.
ALTER TABLE public.call_sessions
  ADD COLUMN phone_number_id text,
  ADD COLUMN outcome text CHECK (outcome IN ('accepted', 'missed', 'rejected', 'failed')),
  ADD COLUMN pre_accepted_at timestamptz,
  ADD COLUMN accept_started_at timestamptz,
  ADD COLUMN hangup_started_at timestamptz,
  -- Meta confirmed that the other party and the business are on the call.
  ADD COLUMN connected_at timestamptz,
  ADD COLUMN outgoing_sdp_answer text,
  -- Heartbeat of the browser holding the call.
  ADD COLUMN last_seen_at timestamptz;

UPDATE public.call_sessions AS s
SET phone_number_id = c.phone_number_id
FROM public.whatsapp_config AS c
WHERE c.account_id = s.account_id;

-- Finalize once with the call history in the same transaction. A terminate
-- arriving ahead of connect leaves a tombstone that a late offer cannot revive.
CREATE FUNCTION public.finish_whatsapp_call(
  p_account uuid, p_line text, p_call text, p_conversation uuid,
  p_contact uuid, p_duration integer, p_at timestamptz,
  p_signal text, p_direction text DEFAULT 'USER_INITIATED'
)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  s public.call_sessions;
  v_outcome text;
  v_message uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_config
    WHERE account_id = p_account AND phone_number_id = p_line
  ) THEN RETURN NULL; END IF;
  IF p_conversation IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account AND contact_id = p_contact
  ) THEN RETURN NULL; END IF;

  INSERT INTO public.call_sessions
    (account_id, phone_number_id, wa_call_id, conversation_id, contact_id,
     offer_sdp, status, expires_at, direction)
  VALUES (p_account, p_line, p_call, p_conversation, p_contact, '', 'ended', p_at, p_direction)
  ON CONFLICT (wa_call_id) DO NOTHING;

  SELECT * INTO s FROM public.call_sessions
  WHERE account_id = p_account AND phone_number_id = p_line AND wa_call_id = p_call
  FOR UPDATE;
  IF NOT FOUND OR s.outcome IS NOT NULL OR s.direction <> p_direction THEN RETURN NULL; END IF;

  v_outcome := CASE
    -- Meta also reports COMPLETED for calls nobody picked up. Only a
    -- duration or a confirmed connection proves that the call took place.
    WHEN p_duration > 0 OR s.connected_at IS NOT NULL THEN 'accepted'
    WHEN p_signal = 'rejected' OR s.end_reason IN ('rejected', 'rejected_by_agent') THEN 'rejected'
    WHEN s.direction = 'BUSINESS_INITIATED' THEN 'failed'
    ELSE 'missed'
  END;

  UPDATE public.call_sessions SET
    status = CASE WHEN v_outcome = 'rejected' THEN 'rejected'
                  WHEN v_outcome = 'failed' THEN 'failed' ELSE 'ended' END,
    outcome = v_outcome, ended_at = p_at,
    -- Keep the technical cause of a missed call for diagnosis.
    end_reason = CASE WHEN s.end_reason IN ('pre_accept_failed', 'accept_failed') THEN s.end_reason ELSE v_outcome END,
    duration_seconds = p_duration, offer_sdp = '', answer_sdp = NULL, outgoing_sdp_answer = NULL
  WHERE id = s.id;

  IF s.conversation_id IS NOT NULL THEN
    INSERT INTO public.messages
      (conversation_id, sender_type, sender_id, content_type, call_outcome,
       call_duration_seconds, message_id, status, created_at)
    VALUES (s.conversation_id,
      CASE WHEN s.direction = 'BUSINESS_INITIATED' THEN 'agent' ELSE 'customer' END,
      CASE WHEN s.direction = 'BUSINESS_INITIATED' THEN s.answered_by END,
      'call', v_outcome, p_duration, p_call, 'delivered', p_at)
    ON CONFLICT (message_id) WHERE content_type = 'call' DO NOTHING
    RETURNING id INTO v_message;

    IF v_message IS NOT NULL THEN
      UPDATE public.conversations SET
        last_message_text = CASE WHEN v_outcome = 'accepted' THEN
          '[call:accepted:' || p_duration::text || ']' ELSE '[call:' || v_outcome || ']' END,
        last_message_at = p_at, updated_at = now()
      WHERE id = s.conversation_id AND account_id = p_account
        AND (last_message_at IS NULL OR last_message_at <= p_at);
    END IF;
  END IF;
  RETURN s.id;
END
$$;

REVOKE ALL ON FUNCTION public.finish_whatsapp_call(uuid,text,text,uuid,uuid,integer,timestamptz,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_whatsapp_call(uuid,text,text,uuid,uuid,integer,timestamptz,text,text)
  TO service_role;

-- ############################################################
-- ##  061_workspace_permissions.sql
-- ############################################################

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

-- The caller’s account, if the permission is live. Inside a scalar subquery the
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

-- ############################################################
-- ##  062_ai_conversation_continuity.sql
-- ############################################################

-- Preserve existing configured caps and protect all legacy pauses.
ALTER TABLE public.ai_configs
  ALTER COLUMN auto_reply_max_per_conversation SET DEFAULT 50,
  ADD COLUMN IF NOT EXISTS auto_reply_unlimited boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auto_reply_reset_hours integer NOT NULL DEFAULT 24 CHECK (auto_reply_reset_hours BETWEEN 1 AND 720),
  ADD COLUMN IF NOT EXISTS auto_reply_resume_idle boolean NOT NULL DEFAULT true;

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS ai_pause_reason text CHECK (ai_pause_reason IN (
    'commercial_closed', 'inactive', 'reply_limit', 'technical', 'manual',
    'medical', 'complaint', 'human_requested', 'needs_human', 'legacy'
  )),
  ADD COLUMN IF NOT EXISTS ai_paused_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_paused_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ai_last_inbound_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_dispatch_id uuid;

UPDATE public.conversations
SET ai_pause_reason = 'legacy'
WHERE ai_autoreply_disabled AND ai_pause_reason IS NULL;

CREATE TABLE IF NOT EXISTS public.ai_conversation_state_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  previous_reason text,
  next_reason text,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_conversation_state_events_lookup
  ON public.ai_conversation_state_events(account_id, conversation_id, created_at DESC);
GRANT SELECT ON public.ai_conversation_state_events TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_conversation_state_events TO service_role;
ALTER TABLE public.ai_conversation_state_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_conversation_state_events_select ON public.ai_conversation_state_events
  FOR SELECT TO authenticated USING (
    public.has_account_permission(account_id, 'conversations.read') AND
    EXISTS (SELECT 1 FROM public.conversations c
            WHERE c.id = conversation_id AND c.account_id = ai_conversation_state_events.account_id)
  );

CREATE OR REPLACE FUNCTION public.audit_ai_conversation_state() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.ai_pause_reason IS NULL AND NOT OLD.ai_autoreply_disabled
     AND NEW.status = 'closed' AND OLD.status <> 'closed'
     AND NEW.assigned_agent_id IS NULL AND NOT NEW.ai_autoreply_disabled THEN
    NEW.ai_pause_reason := 'commercial_closed';
    NEW.ai_autoreply_disabled := true;
  END IF;
  IF NEW.ai_autoreply_disabled AND NEW.ai_pause_reason IS NULL THEN
    NEW.ai_pause_reason := 'manual';
  ELSIF NOT NEW.ai_autoreply_disabled THEN
    NEW.ai_pause_reason := NULL;
  END IF;

  IF NEW.ai_pause_reason IS DISTINCT FROM OLD.ai_pause_reason
     OR NEW.ai_autoreply_disabled IS DISTINCT FROM OLD.ai_autoreply_disabled THEN
    NEW.ai_paused_at := CASE WHEN NEW.ai_autoreply_disabled THEN now() END;
    NEW.ai_paused_by := CASE WHEN NEW.ai_autoreply_disabled THEN auth.uid() END;
    INSERT INTO public.ai_conversation_state_events
      (account_id, conversation_id, previous_reason, next_reason, actor_user_id)
    VALUES (NEW.account_id, NEW.id, OLD.ai_pause_reason, NEW.ai_pause_reason, auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS audit_ai_conversation_state ON public.conversations;
CREATE TRIGGER audit_ai_conversation_state
  BEFORE UPDATE OF ai_autoreply_disabled, ai_pause_reason, status ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.audit_ai_conversation_state();
REVOKE EXECUTE ON FUNCTION public.audit_ai_conversation_state() FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.ai_reply_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  source_kind text NOT NULL CHECK (source_kind IN ('message', 'missed_call')),
  source_id text NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 512),
  activity_at timestamptz NOT NULL,
  send_reserved boolean NOT NULL DEFAULT false,
  UNIQUE(account_id, conversation_id, source_kind, source_id)
);
REVOKE ALL ON public.ai_reply_dispatches FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_reply_dispatches TO service_role;
ALTER TABLE public.ai_reply_dispatches ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.begin_ai_reply(
  p_account uuid, p_conversation uuid, p_contact uuid, p_kind text,
  p_source text, p_activity timestamptz
) RETURNS TABLE(dispatch_id uuid, decision text, reply_count integer)
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  cfg public.ai_configs%ROWTYPE;
  job_id uuid;
  renew boolean;
  activity timestamptz := least(p_activity, now());
BEGIN
  SELECT * INTO c FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account AND contact_id = p_contact FOR UPDATE;
  IF NOT FOUND OR c.assigned_agent_id IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account)
     OR (c.ai_last_inbound_at IS NOT NULL AND c.ai_last_inbound_at > activity) THEN RETURN; END IF;
  SELECT * INTO cfg FROM public.ai_configs
    WHERE account_id = p_account AND is_active AND auto_reply_enabled;
  IF NOT FOUND OR activity IS NULL OR activity < now() - interval '24 hours' THEN RETURN; END IF;
  renew := c.ai_last_inbound_at IS NOT NULL
    AND c.ai_last_inbound_at <= activity - make_interval(hours => cfg.auto_reply_reset_hours);

  -- A pause without a recorded reason is protected too.
  IF c.ai_autoreply_disabled AND (
    c.ai_pause_reason = 'commercial_closed'
    OR (c.ai_pause_reason = 'inactive' AND (p_kind = 'missed_call' OR cfg.auto_reply_resume_idle))
    OR (c.ai_pause_reason = 'reply_limit' AND (renew OR cfg.auto_reply_unlimited))
    OR (c.ai_pause_reason = 'technical' AND renew AND cfg.auto_reply_resume_idle)
  ) IS NOT TRUE THEN
    -- Trickle traffic during a quota pause restarts the inactivity timer.
    IF c.ai_pause_reason = 'reply_limit' THEN
      UPDATE public.conversations SET ai_last_inbound_at = activity WHERE id = c.id;
    END IF;
    RETURN;
  END IF;

  INSERT INTO public.ai_reply_dispatches(account_id, conversation_id, source_kind, source_id, activity_at)
    VALUES (p_account, p_conversation, p_kind, p_source, activity)
    ON CONFLICT (account_id, conversation_id, source_kind, source_id) DO NOTHING
    RETURNING id INTO job_id;
  IF job_id IS NULL THEN RETURN; END IF;
  IF renew THEN c.ai_reply_count := 0; END IF;

  UPDATE public.conversations SET
    ai_dispatch_id = job_id,
    ai_last_inbound_at = activity,
    ai_reply_count = c.ai_reply_count,
    ai_autoreply_disabled = false,
    ai_pause_reason = NULL,
    ai_handoff_summary = CASE WHEN c.ai_autoreply_disabled THEN NULL ELSE c.ai_handoff_summary END,
    status = CASE WHEN c.status = 'closed' THEN 'open' ELSE c.status END
    WHERE id = c.id;

  RETURN QUERY SELECT job_id,
    CASE WHEN NOT cfg.auto_reply_unlimited AND c.ai_reply_count >= cfg.auto_reply_max_per_conversation
      THEN 'limit' ELSE 'reply' END,
    c.ai_reply_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_ai_reply(
  p_account uuid, p_conversation uuid, p_dispatch uuid, p_transfer boolean
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  cfg public.ai_configs%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account FOR UPDATE;
  IF NOT FOUND OR c.ai_dispatch_id IS DISTINCT FROM p_dispatch
     OR c.ai_autoreply_disabled OR c.assigned_agent_id IS NOT NULL THEN RETURN false; END IF;
  SELECT * INTO cfg FROM public.ai_configs WHERE account_id = p_account AND is_active AND auto_reply_enabled;
  IF NOT FOUND OR (NOT p_transfer AND NOT cfg.auto_reply_unlimited
       AND c.ai_reply_count >= cfg.auto_reply_max_per_conversation) THEN RETURN false; END IF;
  UPDATE public.ai_reply_dispatches SET send_reserved = true
    WHERE id = p_dispatch AND conversation_id = p_conversation AND account_id = p_account AND NOT send_reserved;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT p_transfer THEN
    UPDATE public.conversations SET ai_reply_count = least(c.ai_reply_count::bigint + 1, 2147483647)
      WHERE id = c.id;
  END IF;
  RETURN true;
END;
$$;

-- The assignment path has its own durable trigger. Unassigned handoffs
-- notify the account’s agent queue directly.
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned', 'task_due', 'ai_handoff'));

CREATE OR REPLACE FUNCTION public.finish_ai_handoff(
  p_account uuid, p_conversation uuid, p_dispatch uuid, p_reason text,
  p_summary text, p_target uuid
) RETURNS SETOF uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  recipients uuid[];
BEGIN
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation AND account_id = p_account FOR UPDATE;
  IF NOT FOUND OR c.ai_dispatch_id IS DISTINCT FROM p_dispatch
     OR c.ai_autoreply_disabled OR c.assigned_agent_id IS NOT NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = p_target AND p.account_id = p_account
       AND p.account_role::text IN ('agent','supervisor','admin','owner')) THEN p_target := NULL; END IF;
  UPDATE public.conversations SET ai_autoreply_disabled = true, ai_pause_reason = p_reason,
    ai_handoff_summary = p_summary, assigned_agent_id = p_target, ai_dispatch_id = NULL
    WHERE id = c.id;
  IF p_target IS NOT NULL THEN
    RETURN NEXT p_target;
    RETURN;
  END IF;
  SELECT ARRAY(SELECT p.user_id FROM public.profiles p WHERE p.account_id = p_account
    AND p.account_role::text IN ('agent','supervisor','admin','owner')) INTO recipients;
  INSERT INTO public.notifications(account_id, user_id, type, conversation_id, contact_id, title, body)
    SELECT p_account, recipient, 'ai_handoff', c.id, c.contact_id,
      'Conversación pendiente de atención', 'Revisa el motivo de la transferencia en la bandeja.'
      FROM unnest(recipients) AS recipient;
  RETURN QUERY SELECT unnest(recipients);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.begin_ai_reply(uuid, uuid, uuid, text, text, timestamptz),
  public.reserve_ai_reply(uuid, uuid, uuid, boolean),
  public.finish_ai_handoff(uuid, uuid, uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_ai_reply(uuid, uuid, uuid, text, text, timestamptz),
  public.reserve_ai_reply(uuid, uuid, uuid, boolean),
  public.finish_ai_handoff(uuid, uuid, uuid, text, text, uuid) TO service_role;

-- ############################################################
-- ##  063_supervised_learning_memory.sql
-- ############################################################

ALTER TABLE public.ai_configs
  ADD COLUMN IF NOT EXISTS commercial_memory_days integer NOT NULL DEFAULT 180
  CHECK (commercial_memory_days BETWEEN 1 AND 365);

-- Composite FKs make even a service-role programming error fail closed.
CREATE UNIQUE INDEX IF NOT EXISTS contacts_id_account_unique ON public.contacts(id, account_id);
CREATE UNIQUE INDEX IF NOT EXISTS conversations_id_account_unique ON public.conversations(id, account_id);

CREATE TABLE IF NOT EXISTS public.ai_contact_memory (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('name','product','interest','preference')),
  value text CHECK (char_length(value) BETWEEN 1 AND 120),
  source text NOT NULL CHECK (source IN ('customer_message','manual')),
  source_message_id text,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (account_id, contact_id, kind),
  FOREIGN KEY (contact_id, account_id) REFERENCES public.contacts(id, account_id) ON DELETE CASCADE
);
GRANT SELECT ON public.ai_contact_memory TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_contact_memory TO service_role;
ALTER TABLE public.ai_contact_memory ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_contact_memory_read ON public.ai_contact_memory FOR SELECT TO authenticated USING (
  public.has_account_permission(account_id, 'contacts.read')
  AND value IS NOT NULL AND expires_at > now()
);

CREATE TABLE IF NOT EXISTS public.ai_learning_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('agent','gap','correction')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  content text NOT NULL CHECK (char_length(content) <= 4000),
  proposed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','rejected')),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  document_id uuid REFERENCES public.ai_knowledge_documents(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conversation_id, account_id) REFERENCES public.conversations(id, account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ai_learning_proposals_pending
  ON public.ai_learning_proposals(account_id, state, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ai_learning_proposals_one_automated_pending
  ON public.ai_learning_proposals(account_id, conversation_id, source)
  WHERE state = 'pending' AND source <> 'agent';
GRANT SELECT ON public.ai_learning_proposals TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_learning_proposals TO service_role;
ALTER TABLE public.ai_learning_proposals ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_learning_proposals_read ON public.ai_learning_proposals FOR SELECT TO authenticated USING (
  public.has_account_permission(account_id, 'learning.approve')
  OR (proposed_by = auth.uid() AND public.has_account_permission(account_id, 'learning.propose'))
);

-- Atomically publish the reviewed text and its lexical index. No pending
-- text is put in either knowledge table, and no external embedding call is
-- needed to complete approval.
CREATE OR REPLACE FUNCTION public.review_ai_learning(
  p_account uuid, p_proposal uuid, p_user uuid, p_approve boolean,
  p_title text, p_content text
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  proposal public.ai_learning_proposals%ROWTYPE;
  document uuid;
BEGIN
  SELECT * INTO proposal FROM public.ai_learning_proposals
    WHERE account_id = p_account AND id = p_proposal AND state = 'pending' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE account_id = p_account AND user_id = p_user
      AND account_role::text IN ('owner','admin')
  ) THEN RETURN false; END IF;
  IF p_approve THEN
    IF char_length(trim(p_title)) NOT BETWEEN 1 AND 160
       OR char_length(trim(p_content)) NOT BETWEEN 1 AND 4000 THEN RETURN false; END IF;
    INSERT INTO public.ai_knowledge_documents(account_id, created_by, title, content)
      VALUES (p_account, p_user, p_title, p_content) RETURNING id INTO document;
    INSERT INTO public.ai_knowledge_chunks(account_id, document_id, chunk_index, content)
      VALUES (p_account, document, 0, p_content);
  END IF;
  UPDATE public.ai_learning_proposals SET
    state = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
    title = CASE WHEN p_approve THEN p_title ELSE title END,
    content = CASE WHEN p_approve THEN p_content ELSE content END,
    reviewed_by = p_user, reviewed_at = now(), document_id = document
    WHERE id = proposal.id;
  RETURN true;
END;
$$;

-- Keep manual corrections and deletions sticky when the model learns a
-- value again. A conversation refreshes expiry only for live rows.
CREATE OR REPLACE FUNCTION public.remember_ai_contact(
  p_account uuid, p_contact uuid, p_message text, p_values jsonb, p_activity timestamptz
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  ttl integer;
  expiry timestamptz;
BEGIN
  SELECT commercial_memory_days INTO ttl FROM public.ai_configs WHERE account_id = p_account;
  expiry := LEAST(p_activity, now()) + make_interval(days => coalesce(ttl, 180));
  UPDATE public.ai_contact_memory SET expires_at = GREATEST(expires_at, expiry)
    WHERE account_id = p_account AND contact_id = p_contact AND value IS NOT NULL AND expires_at > now();
  INSERT INTO public.ai_contact_memory(account_id, contact_id, kind, value, source, source_message_id, expires_at)
    SELECT p_account, p_contact, item.key, item.value, 'customer_message', p_message, expiry
    FROM jsonb_each_text(p_values) AS item
    ON CONFLICT (account_id, contact_id, kind) DO UPDATE SET
      value = EXCLUDED.value, source_message_id = EXCLUDED.source_message_id,
      expires_at = EXCLUDED.expires_at, updated_at = now()
    WHERE ai_contact_memory.source = 'customer_message'
      AND ai_contact_memory.value IS NOT NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.review_ai_learning(uuid, uuid, uuid, boolean, text, text),
  public.remember_ai_contact(uuid, uuid, text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_ai_learning(uuid, uuid, uuid, boolean, text, text),
  public.remember_ai_contact(uuid, uuid, text, jsonb, timestamptz) TO service_role;

-- ############################################################
-- ##  064_ai_privacy_controls.sql
-- ############################################################

-- Browser clients can observe activation but do not need the encrypted
-- integration credentials. Owner integration changes and administrator
-- policy changes go through the server.
REVOKE ALL ON public.ai_configs FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, account_id, is_active, auto_reply_enabled) ON public.ai_configs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_configs TO service_role;

CREATE INDEX IF NOT EXISTS ai_contact_memory_expiry ON public.ai_contact_memory(expires_at) WHERE value IS NOT NULL;

CREATE OR REPLACE FUNCTION public.refresh_ai_memory_on_interaction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.content_type = 'call' OR NEW.sender_type NOT IN ('customer', 'agent') THEN RETURN NEW; END IF;
  UPDATE public.ai_contact_memory memory
    SET expires_at = GREATEST(memory.expires_at, NEW.created_at + make_interval(days => cfg.commercial_memory_days))
    FROM public.conversations c JOIN public.ai_configs cfg ON cfg.account_id = c.account_id
    WHERE c.id = NEW.conversation_id AND memory.account_id = c.account_id AND memory.contact_id = c.contact_id
      AND memory.value IS NOT NULL AND memory.expires_at > now();
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.refresh_ai_memory_on_interaction() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS refresh_ai_memory_on_interaction ON public.messages;
CREATE TRIGGER refresh_ai_memory_on_interaction AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.refresh_ai_memory_on_interaction();

CREATE OR REPLACE FUNCTION public.prune_expired_ai_memory() RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  DELETE FROM public.ai_contact_memory
  WHERE (account_id, contact_id, kind) IN (
    SELECT account_id, contact_id, kind FROM public.ai_contact_memory
      WHERE value IS NOT NULL AND expires_at <= now() ORDER BY expires_at LIMIT 500
      FOR UPDATE SKIP LOCKED
  )
$$;
REVOKE EXECUTE ON FUNCTION public.prune_expired_ai_memory() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_expired_ai_memory() TO service_role;

-- ############################################################
-- ##  065_call_distribution.sql
-- ############################################################

ALTER TABLE public.call_sessions DROP CONSTRAINT call_sessions_direction_check;
ALTER TABLE public.call_sessions ADD CHECK (direction IN ('USER_INITIATED', 'BUSINESS_INITIATED'));
ALTER TABLE public.call_sessions ADD COLUMN priority_until timestamptz,
  ADD COLUMN assigned_at_ring uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN escalated_at timestamptz,
  ADD COLUMN followup_started_at timestamptz,
  ADD COLUMN transcription_skipped boolean NOT NULL DEFAULT false;

CREATE TABLE public.call_workspace_settings (
  account_id uuid PRIMARY KEY REFERENCES public.accounts ON DELETE CASCADE,
  phone_number_id text NOT NULL,
  distribution_enabled boolean NOT NULL DEFAULT false,
  outbound_enabled boolean NOT NULL DEFAULT false,
  priority_seconds smallint NOT NULL DEFAULT 15 CHECK (priority_seconds BETWEEN 0 AND 25),
  callback_minutes smallint NOT NULL DEFAULT 30 CHECK (callback_minutes BETWEEN 5 AND 480),
  timezone text NOT NULL DEFAULT 'UTC',
  weekdays smallint[] NOT NULL DEFAULT '{1,2,3,4,5}',
  work_start time NOT NULL DEFAULT '09:00',
  work_end time NOT NULL DEFAULT '18:00',
  CHECK (work_end > work_start AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[] AND cardinality(weekdays) > 0)
);
ALTER TABLE public.call_workspace_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_workspace_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.call_workspace_settings TO service_role;

CREATE TABLE public.call_agent_schedule (
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  weekdays smallint[],
  work_start time,
  work_end time,
  pause_until timestamptz,
  available_until timestamptz,
  PRIMARY KEY (account_id, user_id),
  CHECK (weekdays IS NULL OR (cardinality(weekdays) > 0 AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[])),
  CHECK ((work_start IS NULL AND work_end IS NULL) OR (work_start IS NOT NULL AND work_end > work_start))
);
ALTER TABLE public.call_agent_schedule ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_agent_schedule FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.call_agent_schedule TO service_role;

CREATE FUNCTION public.call_available_agents(p_account uuid, p_at timestamptz)
RETURNS SETOF uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p.user_id FROM public.profiles p
    JOIN public.call_workspace_settings w ON w.account_id = p.account_id AND w.distribution_enabled
    LEFT JOIN public.call_agent_schedule a ON a.account_id = p.account_id AND a.user_id = p.user_id
    CROSS JOIN LATERAL (SELECT p_at AT TIME ZONE w.timezone AS local_time) z
  WHERE p.account_id = p_account AND public.account_user_has_permission(p_account, p.user_id, 'calls.control')
    AND (a.pause_until IS NULL OR a.pause_until <= p_at)
    AND (a.available_until > p_at OR (
      EXTRACT(ISODOW FROM z.local_time)::smallint = ANY(COALESCE(a.weekdays, w.weekdays))
      AND z.local_time::time >= COALESCE(a.work_start, w.work_start)
      AND z.local_time::time < COALESCE(a.work_end, w.work_end)
    ))
    AND NOT EXISTS (
      SELECT 1 FROM public.call_sessions s
      WHERE s.account_id = p_account AND s.answered_by = p.user_id
        AND ((s.status = 'claimed' AND s.expires_at > p_at) OR
             (s.status = 'connected' AND
              coalesce(s.last_seen_at, s.connected_at, s.answered_at, s.created_at) > p_at - interval '3 minutes'))
    )
$$;

CREATE FUNCTION public.escalate_whatsapp_call(p_account uuid, p_session uuid)
RETURNS uuid[] LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  s public.call_sessions;
  recipients uuid[];
BEGIN
  SELECT * INTO s FROM public.call_sessions
  WHERE id = p_session AND account_id = p_account AND status = 'ringing'
    AND priority_until <= now() AND escalated_at IS NULL AND expires_at > now()
    AND hangup_started_at IS NULL AND direction = 'USER_INITIATED' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.call_workspace_settings
    WHERE account_id = p_account AND phone_number_id = s.phone_number_id AND distribution_enabled
  ) THEN RETURN NULL; END IF;

  SELECT COALESCE(array_agg(agent_id), '{}'::uuid[]) INTO recipients
  FROM public.call_available_agents(p_account, now()) AS agent_id
  WHERE NOT (agent_id = ANY(s.ring_user_ids));
  UPDATE public.call_sessions SET ring_user_ids = ring_user_ids || recipients, escalated_at = now()
  WHERE id = s.id;
  RETURN recipients;
END
$$;

CREATE INDEX call_sessions_escalation_due ON public.call_sessions(priority_until)
  WHERE status = 'ringing' AND priority_until IS NOT NULL AND escalated_at IS NULL;
CREATE INDEX call_sessions_pending_followup ON public.call_sessions(ended_at)
  WHERE outcome = 'missed' AND followup_started_at IS NULL;
CREATE INDEX call_sessions_participant ON public.call_sessions(account_id, answered_by);

CREATE FUNCTION public.call_working_deadline(p_account uuid, p_user uuid, p_from timestamptz, p_minutes integer)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  slot record;
  left_to_schedule interval := make_interval(mins => p_minutes);
BEGIN
  FOR slot IN
    SELECT greatest(p_from, (d.day::date + COALESCE(a.work_start, w.work_start)) AT TIME ZONE w.timezone) AS starts_at,
           (d.day::date + COALESCE(a.work_end, w.work_end)) AT TIME ZONE w.timezone AS ends_at
    FROM public.call_workspace_settings w
    LEFT JOIN public.call_agent_schedule a ON a.account_id = p_account AND a.user_id = p_user
    CROSS JOIN LATERAL generate_series(
      date_trunc('day', p_from AT TIME ZONE w.timezone),
      date_trunc('day', p_from AT TIME ZONE w.timezone) + interval '45 days',
      interval '1 day'
    ) AS d(day)
    WHERE w.account_id = p_account AND EXTRACT(ISODOW FROM d.day)::smallint = ANY(COALESCE(a.weekdays, w.weekdays))
    ORDER BY d.day
  LOOP
    IF slot.ends_at <= slot.starts_at THEN CONTINUE; END IF;
    IF left_to_schedule <= slot.ends_at - slot.starts_at THEN RETURN slot.starts_at + left_to_schedule; END IF;
    left_to_schedule := left_to_schedule - (slot.ends_at - slot.starts_at);
  END LOOP;
  RETURN p_from + make_interval(mins => p_minutes);
END
$$;

CREATE FUNCTION public.call_next_shift(p_account uuid, p_user uuid)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT min((d.day::date + COALESCE(a.work_start, w.work_start)) AT TIME ZONE w.timezone)
  FROM public.call_workspace_settings w
  LEFT JOIN public.call_agent_schedule a ON a.account_id = p_account AND a.user_id = p_user
  CROSS JOIN LATERAL generate_series(
    date_trunc('day', now() AT TIME ZONE w.timezone),
    date_trunc('day', now() AT TIME ZONE w.timezone) + interval '7 days',
    interval '1 day'
  ) AS d(day)
  WHERE w.account_id = p_account AND EXTRACT(ISODOW FROM d.day)::smallint = ANY(COALESCE(a.weekdays, w.weekdays))
    AND ((d.day::date + COALESCE(a.work_start, w.work_start)) AT TIME ZONE w.timezone) > now()
$$;

ALTER TABLE public.contact_tasks ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE public.contact_tasks DROP CONSTRAINT contact_tasks_created_by_fkey;
ALTER TABLE public.contact_tasks ADD FOREIGN KEY (created_by) REFERENCES auth.users ON DELETE SET NULL;
ALTER TABLE public.contact_tasks ADD COLUMN assigned_user_id uuid REFERENCES auth.users ON DELETE SET NULL,
  ADD COLUMN call_session_id uuid UNIQUE REFERENCES public.call_sessions ON DELETE SET NULL;
DROP POLICY contact_tasks_insert ON public.contact_tasks;
CREATE POLICY contact_tasks_insert ON public.contact_tasks FOR INSERT TO authenticated WITH CHECK (
  public.has_account_permission(account_id, 'conversations.write') AND auth.uid() = created_by
  AND call_session_id IS NULL AND assigned_user_id IS NULL
  AND EXISTS (SELECT 1 FROM public.contacts c WHERE c.id = contact_tasks.contact_id AND c.account_id = contact_tasks.account_id)
  AND (conversation_id IS NULL OR EXISTS (
    SELECT 1 FROM public.conversations c WHERE c.id = contact_tasks.conversation_id
      AND c.account_id = contact_tasks.account_id AND c.contact_id = contact_tasks.contact_id))
);
DROP POLICY contact_tasks_update ON public.contact_tasks;
CREATE POLICY contact_tasks_update ON public.contact_tasks FOR UPDATE TO authenticated USING (
  public.has_account_permission(account_id, 'conversations.write') AND
  (created_by = auth.uid() OR assigned_user_id = auth.uid() OR public.is_account_member(account_id, 'admin')
    OR (call_session_id IS NOT NULL AND assigned_user_id IS NULL))
);
REVOKE UPDATE ON public.contact_tasks FROM authenticated;
GRANT UPDATE (title, notes, due_at, completed_at, notified_at, updated_at) ON public.contact_tasks TO authenticated;

ALTER TABLE public.notifications DROP CONSTRAINT notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned', 'task_due', 'ai_handoff', 'missed_call'));

CREATE FUNCTION public.create_missed_call_task()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  settings public.call_workspace_settings;
  responsible uuid;
BEGIN
  IF NEW.outcome IS DISTINCT FROM 'missed' OR OLD.outcome IS NOT NULL OR NEW.contact_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO settings FROM public.call_workspace_settings
  WHERE account_id = NEW.account_id AND phone_number_id = NEW.phone_number_id AND distribution_enabled;
  IF NOT FOUND THEN RETURN NEW; END IF;

  SELECT c.assigned_agent_id INTO responsible FROM public.conversations c
  WHERE c.id = NEW.conversation_id AND c.account_id = NEW.account_id
    AND public.account_user_has_permission(NEW.account_id, c.assigned_agent_id, 'calls.control');

  INSERT INTO public.contact_tasks
    (account_id, contact_id, conversation_id, assigned_user_id, call_session_id, title, due_at)
  VALUES (NEW.account_id, NEW.contact_id, NEW.conversation_id, responsible, NEW.id,
    'Devolver llamada de WhatsApp', public.call_working_deadline(NEW.account_id, responsible, NEW.ended_at, settings.callback_minutes))
  ON CONFLICT (call_session_id) DO NOTHING;
  IF NOT FOUND THEN RETURN NEW; END IF;

  INSERT INTO public.notifications (account_id, user_id, type, conversation_id, contact_id, title, body)
  SELECT NEW.account_id, p.user_id, 'missed_call', NEW.conversation_id, NEW.contact_id,
    'Llamada de WhatsApp perdida', 'Hay una devolución de llamada pendiente para este contacto.'
  FROM public.profiles p
  WHERE p.account_id = NEW.account_id AND (responsible IS NULL OR p.user_id = responsible)
    AND public.account_user_has_permission(NEW.account_id, p.user_id, 'calls.control');
  RETURN NEW;
END
$$;

CREATE TRIGGER call_session_missed_task AFTER UPDATE OF outcome ON public.call_sessions
FOR EACH ROW EXECUTE FUNCTION public.create_missed_call_task();

DROP POLICY call_sessions_select ON public.call_sessions;
CREATE POLICY call_sessions_select ON public.call_sessions FOR SELECT TO authenticated USING (
  public.has_account_permission(account_id, 'calls.read_team') OR
  (public.has_account_permission(account_id, 'calls.read_own') AND answered_by = auth.uid()) OR
  (public.has_account_permission(account_id, 'calls.control') AND auth.uid() = ANY(ring_user_ids))
);
REVOKE SELECT ON public.call_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, account_id, conversation_id, contact_id, status, direction, ring_user_ids,
  answered_by, answered_at, ended_at, created_at, expires_at, duration_seconds, outcome)
  ON public.call_sessions TO authenticated;
CREATE INDEX call_sessions_unfinished ON public.call_sessions(created_at)
  WHERE outcome IS NULL AND status IN ('claimed', 'connected', 'failed', 'ended', 'rejected');

REVOKE EXECUTE ON FUNCTION public.call_available_agents(uuid,timestamptz),
  public.escalate_whatsapp_call(uuid,uuid), public.call_working_deadline(uuid,uuid,timestamptz,integer),
  public.call_next_shift(uuid,uuid), public.create_missed_call_task() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_available_agents(uuid,timestamptz),
  public.escalate_whatsapp_call(uuid,uuid), public.call_working_deadline(uuid,uuid,timestamptz,integer),
  public.call_next_shift(uuid,uuid) TO service_role;

-- ############################################################
-- ##  066_call_transcripts.sql
-- ############################################################

ALTER TABLE public.call_workspace_settings
  ADD COLUMN transcription_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE public.call_transcription_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts ON DELETE CASCADE,
  granted boolean NOT NULL,
  evidence_source text NOT NULL CHECK (char_length(evidence_source) BETWEEN 1 AND 100),
  evidence_reference text NOT NULL CHECK (char_length(evidence_reference) BETWEEN 1 AND 250),
  purpose text NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 250),
  recorded_by uuid REFERENCES auth.users ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz
);
CREATE INDEX call_transcription_consent_latest
  ON public.call_transcription_consents(account_id, contact_id, recorded_at DESC, id DESC);

CREATE TABLE public.call_transcripts (
  call_session_id uuid PRIMARY KEY REFERENCES public.call_sessions ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  consent_id uuid NOT NULL REFERENCES public.call_transcription_consents ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'processing' CHECK (state IN ('processing','available','partial','unavailable','deleted')),
  transcript_text text,
  summary_text text,
  media_id text,
  media_digest text,
  summary_state text NOT NULL DEFAULT 'idle' CHECK (summary_state IN ('idle','pending','available','failed')),
  received_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX call_transcripts_processing ON public.call_transcripts(next_attempt_at)
 WHERE state = 'processing' OR summary_state = 'pending';

ALTER TABLE public.call_transcription_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_transcripts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_transcription_consents, public.call_transcripts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.call_transcription_consents, public.call_transcripts TO service_role;

-- Deleting a contact removes its calls and their transcripts with it, so it
-- takes the permission to delete transcripts. Jobs without a user, such as
-- closing an account, are not affected.
CREATE FUNCTION public.protect_contact_transcripts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_account_permission(OLD.account_id, 'transcripts.delete')
    AND EXISTS (
      SELECT 1 FROM public.call_sessions s JOIN public.call_transcripts t ON t.call_session_id = s.id
      WHERE s.contact_id = OLD.id AND s.account_id = OLD.account_id AND t.state <> 'deleted' AND t.transcript_text IS NOT NULL
    )
  THEN RAISE EXCEPTION 'This contact has call transcripts you cannot delete' USING ERRCODE = '42501'; END IF;
  RETURN OLD;
END
$$;
REVOKE ALL ON FUNCTION public.protect_contact_transcripts() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER protect_contact_transcripts BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.protect_contact_transcripts();

CREATE FUNCTION public.opt_in_call_transcription(p_account uuid, p_call uuid, p_contact uuid)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE consent public.call_transcription_consents;
BEGIN
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.call_sessions s JOIN public.call_workspace_settings w
      ON w.account_id = s.account_id AND w.phone_number_id = s.phone_number_id
    WHERE s.id = p_call AND s.account_id = p_account AND s.contact_id = p_contact
      AND w.transcription_enabled AND NOT s.transcription_skipped AND s.status = 'claimed'
  ) THEN RETURN NULL; END IF;
  SELECT * INTO consent FROM public.call_transcription_consents
  WHERE account_id = p_account AND contact_id = p_contact
  ORDER BY recorded_at DESC, id DESC LIMIT 1;
  IF consent.granted IS NOT TRUE OR consent.valid_until <= now() THEN RETURN NULL; END IF;
  INSERT INTO public.call_transcripts(call_session_id, account_id, consent_id)
    VALUES (p_call, p_account, consent.id) ON CONFLICT DO NOTHING;
  RETURN consent.purpose;
END
$$;

CREATE FUNCTION public.record_call_transcription_consent(
  p_account uuid, p_contact uuid, p_actor uuid, p_granted boolean,
  p_source text, p_reference text, p_purpose text, p_valid_until timestamptz
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE new_id uuid;
BEGIN
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.call_transcription_consents
    (account_id, contact_id, recorded_by, granted, evidence_source, evidence_reference, purpose, valid_until)
  VALUES (p_account, p_contact, p_actor, p_granted, p_source, p_reference, p_purpose, p_valid_until)
  RETURNING id INTO new_id;

  IF NOT p_granted THEN
    UPDATE public.call_transcripts t SET state = 'unavailable', summary_state = 'idle',
      media_id = NULL, media_digest = NULL
    FROM public.call_sessions s
    -- Also when the call just ended and Meta has not delivered the text yet.
    WHERE s.id = t.call_session_id AND s.account_id = p_account AND s.contact_id = p_contact
      AND t.state = 'processing';
  END IF;
  RETURN new_id;
END
$$;

REVOKE EXECUTE ON FUNCTION public.opt_in_call_transcription(uuid,uuid,uuid),
  public.record_call_transcription_consent(uuid,uuid,uuid,boolean,text,text,text,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.opt_in_call_transcription(uuid,uuid,uuid),
  public.record_call_transcription_consent(uuid,uuid,uuid,boolean,text,text,text,timestamptz)
  TO service_role;

-- ############################################################
-- ##  067_call_access_and_permissions.sql
-- ############################################################

CREATE TABLE public.whatsapp_call_grants (
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  phone_number_id text NOT NULL,
  recipient text NOT NULL,
  provider_message_id text NOT NULL,
  granted boolean NOT NULL,
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (account_id, phone_number_id, recipient)
);
ALTER TABLE public.whatsapp_call_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_call_grants FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_call_grants TO service_role;

CREATE FUNCTION public.record_whatsapp_call_grant(
  p_account uuid, p_line text, p_recipient text, p_message text, p_granted boolean, p_at timestamptz
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.whatsapp_call_grants
    (account_id, phone_number_id, recipient, provider_message_id, granted, occurred_at)
  VALUES (p_account, p_line, p_recipient, p_message, p_granted, p_at)
  ON CONFLICT (account_id, phone_number_id, recipient) DO UPDATE SET
    provider_message_id = excluded.provider_message_id, granted = excluded.granted, occurred_at = excluded.occurred_at
  WHERE excluded.occurred_at > whatsapp_call_grants.occurred_at OR
    (excluded.occurred_at = whatsapp_call_grants.occurred_at AND NOT excluded.granted)
$$;
REVOKE EXECUTE ON FUNCTION public.record_whatsapp_call_grant(uuid,text,text,text,boolean,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_whatsapp_call_grant(uuid,text,text,text,boolean,timestamptz) TO service_role;

-- Access to call entries in the thread follows the same live permissions as
-- call history, including rows sent via Postgres Changes.
CREATE FUNCTION public.can_read_call_message(p_conversation uuid, p_call text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversations c
    LEFT JOIN public.call_sessions s ON s.account_id = c.account_id
      AND s.wa_call_id = p_call AND s.conversation_id = c.id
    WHERE c.id = p_conversation AND (
      public.has_account_permission(c.account_id, 'calls.read_team') OR
      (public.has_account_permission(c.account_id, 'calls.read_own') AND
        (s.answered_by = auth.uid() OR (s.answered_by IS NULL AND s.assigned_at_ring = auth.uid())))
    )
  )
$$;
REVOKE EXECUTE ON FUNCTION public.can_read_call_message(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_call_message(uuid,text) TO authenticated;
CREATE POLICY call_message_read ON public.messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING (content_type <> 'call' OR public.can_read_call_message(conversation_id, message_id));

CREATE OR REPLACE FUNCTION public.process_due_tasks()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account uuid;
  v_count integer := 0;
  v_task record;
BEGIN
  SELECT account_id INTO v_account FROM public.profiles WHERE user_id = v_user;
  IF v_account IS NULL THEN RETURN 0; END IF;

  FOR v_task IN SELECT t.* FROM public.contact_tasks t
    WHERE t.account_id = v_account AND t.due_at <= now()
      AND t.completed_at IS NULL AND t.notified_at IS NULL
      AND (t.created_by = v_user OR t.assigned_user_id = v_user OR
        (t.call_session_id IS NOT NULL AND t.assigned_user_id IS NULL
          AND public.has_account_permission(v_account, 'calls.control')))
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.contact_tasks SET notified_at = now(), updated_at = now() WHERE id = v_task.id;
    INSERT INTO public.notifications
      (account_id, user_id, type, conversation_id, contact_id, actor_user_id, title, body)
    SELECT v_account, p.user_id, 'task_due', v_task.conversation_id, v_task.contact_id,
      v_task.created_by, v_task.title, coalesce(v_task.notes, '')
    FROM public.profiles p WHERE p.account_id = v_account AND (
      p.user_id = coalesce(v_task.assigned_user_id, v_task.created_by) OR
      (v_task.call_session_id IS NOT NULL AND v_task.assigned_user_id IS NULL
        AND public.account_user_has_permission(v_account, p.user_id, 'calls.control'))
    );
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END
$$;

-- ############################################################
-- ##  068_web_push.sql
-- ############################################################

CREATE TABLE public.web_push_subscriptions (
  endpoint text PRIMARY KEY CHECK (length(endpoint) <= 2048),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX web_push_subscriptions_account_user
  ON public.web_push_subscriptions(account_id, user_id);

ALTER TABLE public.web_push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.web_push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.web_push_subscriptions TO service_role;

CREATE FUNCTION public.register_web_push(
  p_account_id uuid, p_user_id uuid, p_endpoint text, p_p256dh text, p_auth text
) RETURNS boolean
LANGUAGE sql
SET search_path = ''
AS $$
  WITH saved AS (
    INSERT INTO public.web_push_subscriptions (account_id, user_id, endpoint, p256dh, auth)
    SELECT p_account_id, p_user_id, p_endpoint, p_p256dh, p_auth
    WHERE EXISTS (SELECT 1 FROM public.profiles WHERE account_id = p_account_id AND user_id = p_user_id)
    ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, updated_at = now()
    WHERE web_push_subscriptions.account_id = EXCLUDED.account_id
      AND web_push_subscriptions.user_id = EXCLUDED.user_id
    RETURNING true
  )
  SELECT EXISTS (SELECT 1 FROM saved);
$$;

REVOKE ALL ON FUNCTION public.register_web_push(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_web_push(uuid, uuid, text, text, text) TO service_role;

CREATE FUNCTION public.web_push_recipients(p_account_id uuid, p_user_ids uuid[], p_kind text)
RETURNS TABLE(endpoint text, p256dh text, auth text)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT s.endpoint, s.p256dh, s.auth FROM public.web_push_subscriptions s
  WHERE s.account_id = p_account_id
    AND (p_user_ids IS NULL OR s.user_id = ANY(p_user_ids))
    AND CASE
      WHEN p_kind = 'call' THEN public.account_user_has_permission(s.account_id, s.user_id, 'calls.control')
      WHEN p_kind IN ('message', 'transfer') THEN public.account_user_has_permission(s.account_id, s.user_id, 'conversations.read')
      ELSE false
    END;
$$;

REVOKE ALL ON FUNCTION public.web_push_recipients(uuid, uuid[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_push_recipients(uuid, uuid[], text) TO service_role;

-- ############################################################
-- ##  069_inbox_snooze.sql
-- ############################################################

ALTER TABLE public.conversations
  ADD COLUMN snoozed_until timestamptz,
  ADD COLUMN last_inbox_sender text CHECK (last_inbox_sender IN ('customer', 'agent', 'bot')),
  ADD COLUMN last_inbox_message_at timestamptz,
  ADD COLUMN last_inbox_message_id uuid;

CREATE INDEX conversations_next_snooze
  ON public.conversations(snoozed_until) WHERE status = 'pending' AND snoozed_until IS NOT NULL;

CREATE FUNCTION public.clear_inactive_conversation_snooze() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status <> 'pending' THEN NEW.snoozed_until := NULL; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER clear_inactive_conversation_snooze
  BEFORE UPDATE OF status, snoozed_until ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.clear_inactive_conversation_snooze();

CREATE FUNCTION public.reopen_due_conversations() RETURNS bigint
LANGUAGE sql SET search_path = '' AS $$
  WITH reopened AS (
    UPDATE public.conversations SET status = 'open', snoozed_until = NULL, updated_at = now()
    WHERE status = 'pending' AND snoozed_until <= now()
    RETURNING id
  ) SELECT count(*) FROM reopened;
$$;

CREATE FUNCTION public.update_inbox_message_direction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.content_type = 'call' OR NEW.sender_type IS NULL THEN RETURN NEW; END IF;
  UPDATE public.conversations
    SET last_inbox_message_at = NEW.created_at, last_inbox_message_id = NEW.id, last_inbox_sender = NEW.sender_type
  WHERE id = NEW.conversation_id AND (last_inbox_message_at IS NULL
    OR (last_inbox_message_at, last_inbox_message_id) < (NEW.created_at, NEW.id));
  RETURN NEW;
END;
$$;

CREATE TRIGGER update_inbox_message_direction
  AFTER INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION public.update_inbox_message_direction();

WITH recent AS (
  SELECT DISTINCT ON (conversation_id) id, conversation_id, created_at, sender_type
  FROM public.messages WHERE content_type <> 'call'
  ORDER BY conversation_id, created_at DESC, id DESC
)
UPDATE public.conversations c
SET last_inbox_message_at = recent.created_at, last_inbox_message_id = recent.id, last_inbox_sender = recent.sender_type
FROM recent WHERE c.id = recent.conversation_id AND (c.last_inbox_message_at IS NULL
  OR (c.last_inbox_message_at, c.last_inbox_message_id) < (recent.created_at, recent.id));

REVOKE ALL ON FUNCTION public.reopen_due_conversations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reopen_due_conversations() TO service_role;
REVOKE ALL ON FUNCTION public.update_inbox_message_direction() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_inactive_conversation_snooze() FROM PUBLIC, anon, authenticated;

-- ############################################################
-- ##  REGISTRO DE APLICACION  (P0-SEC-07)
-- ############################################################

-- Deja constancia de que este bundle se aplicó, para que
-- docs/deploy/check-applied.sql pueda responder "que le falta a este
-- proyecto" sin deducirlo del esquema.
--
-- Una fila por MIGRACION, no por bundle: los bundles se solapan
-- (full-install contiene todas), asi que registrar por archivo haria
-- imposible saber si una migracion concreta esta puesta.
--
-- ON CONFLICT DO NOTHING: reejecutar no duplica filas ni reescribe la
-- fecha. La primera aplicacion es el dato con valor; la repeticion no.
CREATE TABLE IF NOT EXISTS public.schema_release (
  version TEXT PRIMARY KEY,
  bundle TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  applied_by TEXT NOT NULL DEFAULT current_user
);
ALTER TABLE public.schema_release ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.schema_release FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.schema_release TO service_role;

INSERT INTO public.schema_release (version, bundle) VALUES
  ('059', 'docs/deploy/wacrm-next-2-main.sql'),
  ('061', 'docs/deploy/wacrm-next-2-main.sql'),
  ('062', 'docs/deploy/wacrm-next-2-main.sql'),
  ('063', 'docs/deploy/wacrm-next-2-main.sql'),
  ('064', 'docs/deploy/wacrm-next-2-main.sql'),
  ('065', 'docs/deploy/wacrm-next-2-main.sql'),
  ('066', 'docs/deploy/wacrm-next-2-main.sql'),
  ('067', 'docs/deploy/wacrm-next-2-main.sql'),
  ('068', 'docs/deploy/wacrm-next-2-main.sql'),
  ('069', 'docs/deploy/wacrm-next-2-main.sql')
ON CONFLICT (version) DO NOTHING;
