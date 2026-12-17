-- ============================================================
-- 073_tenant_references
--
-- Una fila y todo lo que referencia pertenecen a la misma empresa:
--
--   1. Referencias: se comprueban al crear la fila o al cambiar la columna.
--      Las filas que ya existen no se revisan ni se bloquean.
--   2. Lectura retirada: cinco tablas más respetan los permisos por empresa.
--   3. `members.manage` y `contacts.export` los delega solo el propietario.
--   4. Archivos: los adjuntos de la empresa los escribe quien puede operar
--      (agente o superior) y el listado de logotipos lo lee su empresa. Las
--      URL públicas no pasan por estas políticas.
--
-- Va antes del despliegue: funciona con la aplicación desplegada hoy y con la
-- instalación anterior. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';
-- En el mismo orden que al guardar un mensaje: con tráfico, el orden contrario
-- puede cancelar ese guardado.
LOCK TABLE public.messages, public.conversations IN SHARE ROW EXCLUSIVE MODE;

-- ------------------------------------------------------------
-- 1. Referencias
-- ------------------------------------------------------------

-- Empresa de una fila referenciada; NULL si no existe. `user` busca por
-- usuario y `profile` por perfil.
CREATE OR REPLACE FUNCTION public.reference_account(p_kind text, p_id uuid)
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  CASE p_kind
    WHEN 'user' THEN RETURN (SELECT account_id FROM public.profiles WHERE user_id = p_id);
    WHEN 'profile' THEN RETURN (SELECT account_id FROM public.profiles WHERE id = p_id);
    WHEN 'contact' THEN RETURN (SELECT account_id FROM public.contacts WHERE id = p_id);
    WHEN 'conversation' THEN RETURN (SELECT account_id FROM public.conversations WHERE id = p_id);
    WHEN 'message' THEN RETURN (
      SELECT c.account_id FROM public.messages m
      JOIN public.conversations c ON c.id = m.conversation_id WHERE m.id = p_id);
    WHEN 'tag' THEN RETURN (SELECT account_id FROM public.tags WHERE id = p_id);
    WHEN 'custom_field' THEN RETURN (SELECT account_id FROM public.custom_fields WHERE id = p_id);
    WHEN 'pipeline' THEN RETURN (SELECT account_id FROM public.pipelines WHERE id = p_id);
    WHEN 'stage' THEN RETURN (
      SELECT p.account_id FROM public.pipeline_stages s
      JOIN public.pipelines p ON p.id = s.pipeline_id WHERE s.id = p_id);
    WHEN 'broadcast' THEN RETURN (SELECT account_id FROM public.broadcasts WHERE id = p_id);
    WHEN 'ad_account' THEN RETURN (SELECT account_id FROM public.ad_accounts WHERE id = p_id);
    WHEN 'ad_campaign' THEN RETURN (SELECT account_id FROM public.ad_campaigns WHERE id = p_id);
    WHEN 'document' THEN RETURN (SELECT account_id FROM public.ai_knowledge_documents WHERE id = p_id);
  END CASE;
END;
$$;
REVOKE ALL ON FUNCTION public.reference_account(text, uuid) FROM PUBLIC, anon, authenticated;

-- Argumentos: primero la columna que da la empresa de la fila (`account_id`, o
-- `columna:tipo` si la hereda de un padre) y después cada referencia.
CREATE OR REPLACE FUNCTION public.enforce_same_account()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := to_jsonb(OLD);
  v_owner text[] := string_to_array(TG_ARGV[0], ':');
  v_account uuid;
  v_ref text[];
  v_id uuid;
BEGIN
  FOR i IN 1 .. TG_NARGS - 1 LOOP
    v_ref := string_to_array(TG_ARGV[i], ':');
    v_id := v_new ->> v_ref[1];
    CONTINUE WHEN v_id IS NULL;
    -- Lo que no cambia no se revisa: una fila antigua se puede seguir editando.
    CONTINUE WHEN TG_OP = 'UPDATE'
      AND v_new -> v_ref[1] = v_old -> v_ref[1]
      AND v_new -> v_owner[1] = v_old -> v_owner[1];

    IF v_account IS NULL THEN
      v_account := v_new ->> v_owner[1];
      IF v_owner[2] IS NOT NULL THEN
        v_account := public.reference_account(v_owner[2], v_account);
      END IF;
    END IF;
    CONTINUE WHEN public.reference_account(v_ref[2], v_id) = v_account;

    -- Un flujo o una automatización puede conservar como responsable a quien ya
    -- salió. El servidor sigue y la fila queda sin asignar, como en una baja.
    IF v_ref[2] IN ('user', 'profile') AND auth.uid() IS NULL THEN
      NEW := jsonb_populate_record(NEW, jsonb_build_object(v_ref[1], NULL));
      CONTINUE;
    END IF;

    -- El mismo error que si no existiera: no dice si es de otra empresa.
    RAISE EXCEPTION '%.% does not reference a row of this account', TG_TABLE_NAME, v_ref[1]
      USING ERRCODE = 'foreign_key_violation';
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_same_account() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('conversations', 'account_id', ARRAY['contact_id:contact', 'assigned_agent_id:user']),
    ('messages', 'conversation_id:conversation', ARRAY['reply_to_message_id:message']),
    ('message_reactions', 'message_id:message', ARRAY['conversation_id:conversation']),
    ('contact_notes', 'account_id', ARRAY['contact_id:contact']),
    ('contact_tags', 'contact_id:contact', ARRAY['tag_id:tag']),
    ('contact_custom_values', 'contact_id:contact', ARRAY['custom_field_id:custom_field']),
    ('deals', 'account_id', ARRAY['contact_id:contact', 'conversation_id:conversation',
      'pipeline_id:pipeline', 'stage_id:stage', 'assigned_to:profile']),
    ('broadcast_recipients', 'broadcast_id:broadcast', ARRAY['contact_id:contact']),
    ('ad_campaigns', 'account_id', ARRAY['ad_account_id:ad_account']),
    ('ad_metrics_daily', 'account_id', ARRAY['campaign_id:ad_campaign']),
    ('tracked_links', 'account_id', ARRAY['campaign_id:ad_campaign']),
    ('ai_knowledge_chunks', 'account_id', ARRAY['document_id:document'])
  ) AS items(tablename, owner_column, refs)
  LOOP
    -- OR REPLACE no bloquea las lecturas, a diferencia de DROP TRIGGER.
    EXECUTE format(
      'CREATE OR REPLACE TRIGGER enforce_same_account BEFORE INSERT OR UPDATE OF %s ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.enforce_same_account(%s)',
      (SELECT string_agg(quote_ident(split_part(c, ':', 1)), ', ') FROM unnest(item.owner_column || item.refs) c),
      item.tablename,
      (SELECT string_agg(quote_literal(c), ', ') FROM unnest(item.owner_column || item.refs) c));
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 2. Lectura retirada: la misma capa restrictiva de la 061.
-- ------------------------------------------------------------

DO $$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('attribution_events', 'account_id', 'contacts.read'),
    ('broadcast_recipients', '(SELECT account_id FROM public.broadcasts WHERE id = broadcast_recipients.broadcast_id)', 'contacts.read'),
    ('automation_logs', 'account_id', 'conversations.read'),
    ('ai_usage_log', 'account_id', 'reports.read'),
    ('member_presence', 'account_id', 'members.read')
  ) AS items(tablename, account_expression, permission)
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS workspace_read ON public.%I', item.tablename);
    EXECUTE format(
      'CREATE POLICY workspace_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated
         USING ((%s) = (SELECT public.permitted_account(%L)))',
      item.tablename, item.account_expression, item.permission);
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 3. Permisos que por defecto son del propietario: los delega él.
-- ------------------------------------------------------------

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
      AND (rule.default_min_role <> 'owner' OR public.is_account_member(target_account_id, 'owner'))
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
  IF NOT public.is_account_member(target_account_id, 'owner') AND EXISTS (
    SELECT 1 FROM public.workspace_permission_rules rule
    WHERE rule.permission = target_permission AND rule.default_min_role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Only the owner can delegate this permission' USING ERRCODE = '42501';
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

REVOKE ALL ON FUNCTION public.get_workspace_permission_settings(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_workspace_permission_settings(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.set_workspace_role_permission(uuid, public.account_role_enum, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_workspace_role_permission(uuid, public.account_role_enum, text, boolean)
  TO authenticated;

-- ------------------------------------------------------------
-- 4. Archivos
-- ------------------------------------------------------------

DROP POLICY IF EXISTS "Members can upload chat media" ON storage.objects;
CREATE POLICY "Members can upload chat media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can update chat media" ON storage.objects;
CREATE POLICY "Members can update chat media"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can delete chat media" ON storage.objects;
CREATE POLICY "Members can delete chat media"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

-- `flow-media` conserva las carpetas por usuario anteriores a la 020.
DROP POLICY IF EXISTS "Members can upload flow media" ON storage.objects;
CREATE POLICY "Members can upload flow media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can update flow media" ON storage.objects;
CREATE POLICY "Members can update flow media"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can delete flow media" ON storage.objects;
CREATE POLICY "Members can delete flow media"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Brand assets are publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "Members can read brand assets" ON storage.objects;
CREATE POLICY "Members can read brand assets"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('073', 'supabase/migrations/073_tenant_references.sql')
ON CONFLICT (version) DO NOTHING;
