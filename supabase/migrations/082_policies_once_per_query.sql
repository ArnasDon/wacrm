-- ============================================================
-- 082_policies_once_per_query
--
-- Mismas reglas de acceso, preguntadas una vez por consulta (DB-001).
--
-- Las políticas llamaban a `is_account_member(account_id, …)` y a
-- `has_account_permission(account_id, …)` en cada fila. Ahora comparan la
-- empresa de la fila con `(SELECT member_account(…))` o
-- `(SELECT permitted_account(…))`, que Postgres calcula una sola vez y con lo
-- que además puede usar los índices por empresa. Equivale porque una persona
-- pertenece a una sola empresa: `profiles.user_id` es único.
--
--   1. Las `*_modify` (FOR ALL) pasan a crear, editar y borrar por separado.
--      Para leer sobraban: piden más rol que la política de lectura.
--   2. En las tablas hijas la comparación va dentro del EXISTS sobre su padre.
--   3. `auth.uid()` también va en un SELECT.
--   4. Guardar los pasos de una automatización los sustituye en una
--      transacción.
--
-- No cambian: las de Storage, que se preguntan por un objeto cada vez;
-- `account_invitations`, que depende del rol de cada invitación; y
-- `call_message_read`, que solo mira los mensajes de llamada.
--
-- CUÁNDO: DESPUÉS de desplegar, en un momento tranquilo. Necesita la 081 y
-- cierra un instante casi todas las tablas. No espera con ninguna cerrada: si
-- alguna está en uso las suelta todas y reintenta durante unos 10 s. Si no lo
-- consigue, falla sin cambiar nada; basta con repetir. Dura menos de un
-- segundo. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

DO $$
DECLARE
  v_tables text := (
    SELECT string_agg(DISTINCT format('%I.%I', schemaname, tablename), ', ')
    FROM pg_catalog.pg_policies WHERE schemaname = 'public'
  );
BEGIN
  FOR attempt IN 1..50 LOOP
    BEGIN
      EXECUTE format('LOCK TABLE %s IN ACCESS EXCLUSIVE MODE NOWAIT', v_tables);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      PERFORM pg_catalog.pg_sleep(0.2);
    END;
  END LOOP;
  RAISE EXCEPTION '082: hay tablas en uso; no se ha cambiado nada'
    USING HINT = 'Repetir en un momento más tranquilo. Si se repite, buscar en pg_stat_activity un autovacuum o una consulta larga.';
END;
$$;

-- La empresa de quien pregunta, si su rol llega a `min_role`. Misma regla que
-- `is_account_member`, sin depender de la fila.
CREATE OR REPLACE FUNCTION public.member_account(min_role public.account_role_enum DEFAULT 'viewer')
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.account_id FROM public.profiles p
  WHERE p.user_id = auth.uid()
    AND public.account_role_rank(p.account_role) >= public.account_role_rank(min_role);
$$;
REVOKE ALL ON FUNCTION public.member_account(public.account_role_enum) FROM PUBLIC;
-- `anon` también: las políticas sin rol se evalúan para una petición sin sesión.
GRANT EXECUTE ON FUNCTION public.member_account(public.account_role_enum) TO anon, authenticated, service_role;

-- ------------------------------------------------------------
-- Políticas, por tabla
-- ------------------------------------------------------------

-- accounts
ALTER POLICY accounts_select ON public.accounts USING (id = (SELECT public.member_account()));
ALTER POLICY accounts_update ON public.accounts
  USING (id = (SELECT public.member_account('admin')))
  WITH CHECK (id = (SELECT public.member_account('admin')));

-- ad_accounts
ALTER POLICY ad_accounts_delete ON public.ad_accounts USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY ad_accounts_insert ON public.ad_accounts WITH CHECK (account_id = (SELECT public.member_account('owner')));
ALTER POLICY ad_accounts_select ON public.ad_accounts USING (account_id = (SELECT public.member_account()));
ALTER POLICY ad_accounts_update ON public.ad_accounts USING (account_id = (SELECT public.member_account('owner')));

-- ad_campaigns
ALTER POLICY ad_campaigns_delete ON public.ad_campaigns USING (account_id = (SELECT public.member_account('admin')) AND is_manual);
ALTER POLICY ad_campaigns_insert ON public.ad_campaigns WITH CHECK (account_id = (SELECT public.member_account('admin')) AND is_manual);
ALTER POLICY ad_campaigns_select ON public.ad_campaigns USING (account_id = (SELECT public.member_account()));
ALTER POLICY ad_campaigns_update ON public.ad_campaigns USING (account_id = (SELECT public.member_account('admin')));

-- ad_entities
ALTER POLICY ad_entities_select ON public.ad_entities USING (account_id = (SELECT public.member_account()));

-- ad_metrics_daily
ALTER POLICY ad_metrics_daily_delete ON public.ad_metrics_daily USING (account_id = (SELECT public.member_account('admin')) AND origin = 'manual');
ALTER POLICY ad_metrics_daily_insert ON public.ad_metrics_daily
  WITH CHECK (account_id = (SELECT public.member_account('admin')) AND origin = 'manual');
ALTER POLICY ad_metrics_daily_select ON public.ad_metrics_daily USING (account_id = (SELECT public.member_account()));
ALTER POLICY ad_metrics_daily_update ON public.ad_metrics_daily
  USING (account_id = (SELECT public.member_account('admin')) AND origin = 'manual')
  WITH CHECK (account_id = (SELECT public.member_account('admin')) AND origin = 'manual');

-- ai_configs
ALTER POLICY ai_configs_delete ON public.ai_configs USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_configs_insert ON public.ai_configs WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_configs_select ON public.ai_configs USING (account_id = (SELECT public.member_account()));
ALTER POLICY ai_configs_update ON public.ai_configs USING (account_id = (SELECT public.member_account('admin')));

-- ai_contact_memory
ALTER POLICY ai_contact_memory_read ON public.ai_contact_memory
  USING (account_id = (SELECT public.permitted_account('contacts.read')) AND value IS NOT NULL AND expires_at > now());

-- ai_conversation_state_events
ALTER POLICY ai_conversation_state_events_select ON public.ai_conversation_state_events
  USING (account_id = (SELECT public.permitted_account('conversations.read'))
    AND EXISTS (SELECT 1 FROM public.conversations c
      WHERE c.id = ai_conversation_state_events.conversation_id AND c.account_id = ai_conversation_state_events.account_id));

-- ai_conversation_summaries
ALTER POLICY ai_conversation_summaries_select ON public.ai_conversation_summaries
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = ai_conversation_summaries.conversation_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_read ON public.ai_conversation_summaries
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = ai_conversation_summaries.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.read'))));

-- ai_knowledge_chunks
ALTER POLICY ai_knowledge_chunks_delete ON public.ai_knowledge_chunks USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_knowledge_chunks_insert ON public.ai_knowledge_chunks WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_knowledge_chunks_select ON public.ai_knowledge_chunks USING (account_id = (SELECT public.member_account()));
ALTER POLICY ai_knowledge_chunks_update ON public.ai_knowledge_chunks USING (account_id = (SELECT public.member_account('admin')));

-- ai_knowledge_documents
ALTER POLICY ai_knowledge_documents_delete ON public.ai_knowledge_documents USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_knowledge_documents_insert ON public.ai_knowledge_documents WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_knowledge_documents_select ON public.ai_knowledge_documents USING (account_id = (SELECT public.member_account()));
ALTER POLICY ai_knowledge_documents_update ON public.ai_knowledge_documents USING (account_id = (SELECT public.member_account('admin')));

-- ai_learning_proposals
ALTER POLICY ai_learning_proposals_read ON public.ai_learning_proposals
  USING (account_id = (SELECT public.permitted_account('learning.approve'))
    OR (proposed_by = (SELECT auth.uid()) AND account_id = (SELECT public.permitted_account('learning.propose'))));

-- ai_usage_log
ALTER POLICY ai_usage_log_select ON public.ai_usage_log USING (account_id = (SELECT public.member_account('admin')));

-- api_keys
ALTER POLICY api_keys_delete ON public.api_keys USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY api_keys_insert ON public.api_keys WITH CHECK (account_id = (SELECT public.member_account('owner')));
ALTER POLICY api_keys_select ON public.api_keys USING (account_id = (SELECT public.member_account()));
ALTER POLICY api_keys_update ON public.api_keys USING (account_id = (SELECT public.member_account('owner')));

-- attribution_events
ALTER POLICY attribution_events_select ON public.attribution_events USING (account_id = (SELECT public.member_account()));

-- audit_log
ALTER POLICY audit_log_select ON public.audit_log USING (account_id = (SELECT public.member_account('owner')));

-- automation_logs
ALTER POLICY automation_logs_select ON public.automation_logs USING (account_id = (SELECT public.member_account()));

-- automation_steps
DROP POLICY IF EXISTS automation_steps_modify ON public.automation_steps;
DROP POLICY IF EXISTS automation_steps_insert ON public.automation_steps;
DROP POLICY IF EXISTS automation_steps_update ON public.automation_steps;
DROP POLICY IF EXISTS automation_steps_delete ON public.automation_steps;
CREATE POLICY automation_steps_insert ON public.automation_steps FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id AND a.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY automation_steps_update ON public.automation_steps FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id AND a.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY automation_steps_delete ON public.automation_steps FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id AND a.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY automation_steps_select ON public.automation_steps
  USING (EXISTS (SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id AND a.account_id = (SELECT public.member_account())));

-- automations
ALTER POLICY automations_delete ON public.automations USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY automations_insert ON public.automations WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY automations_select ON public.automations USING (account_id = (SELECT public.member_account()));
ALTER POLICY automations_update ON public.automations USING (account_id = (SELECT public.member_account('agent')));

-- broadcast_recipients
DROP POLICY IF EXISTS broadcast_recipients_modify ON public.broadcast_recipients;
DROP POLICY IF EXISTS broadcast_recipients_insert ON public.broadcast_recipients;
DROP POLICY IF EXISTS broadcast_recipients_update ON public.broadcast_recipients;
DROP POLICY IF EXISTS broadcast_recipients_delete ON public.broadcast_recipients;
CREATE POLICY broadcast_recipients_insert ON public.broadcast_recipients FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY broadcast_recipients_update ON public.broadcast_recipients FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY broadcast_recipients_delete ON public.broadcast_recipients FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.member_account('admin'))));
ALTER POLICY broadcast_recipients_select ON public.broadcast_recipients
  USING (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_read ON public.broadcast_recipients
  USING (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.permitted_account('contacts.read'))));

-- broadcast_settings
ALTER POLICY broadcast_settings_select ON public.broadcast_settings USING (account_id = (SELECT public.member_account()));

-- broadcasts
ALTER POLICY broadcasts_delete ON public.broadcasts USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY broadcasts_insert ON public.broadcasts WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY broadcasts_select ON public.broadcasts USING (account_id = (SELECT public.member_account()));
ALTER POLICY broadcasts_update ON public.broadcasts USING (account_id = (SELECT public.member_account('admin')));

-- call_sessions
ALTER POLICY call_sessions_select ON public.call_sessions
  USING (account_id = (SELECT public.permitted_account('calls.read_team'))
    OR (account_id = (SELECT public.permitted_account('calls.read_own')) AND answered_by = (SELECT auth.uid()))
    OR (account_id = (SELECT public.permitted_account('calls.control')) AND (SELECT auth.uid()) = ANY (ring_user_ids)));

-- contact_custom_values
DROP POLICY IF EXISTS contact_custom_values_modify ON public.contact_custom_values;
DROP POLICY IF EXISTS contact_custom_values_insert ON public.contact_custom_values;
DROP POLICY IF EXISTS contact_custom_values_update ON public.contact_custom_values;
DROP POLICY IF EXISTS contact_custom_values_delete ON public.contact_custom_values;
CREATE POLICY contact_custom_values_insert ON public.contact_custom_values FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY contact_custom_values_update ON public.contact_custom_values FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY contact_custom_values_delete ON public.contact_custom_values FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY contact_custom_values_select ON public.contact_custom_values
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.contact_custom_values
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))));
ALTER POLICY workspace_insert ON public.contact_custom_values
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.read')) AND c.account_id = (SELECT public.permitted_account('contacts.write'))));
ALTER POLICY workspace_read ON public.contact_custom_values
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.read'))));
ALTER POLICY workspace_update ON public.contact_custom_values
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))));

-- contact_notes
ALTER POLICY contact_notes_delete ON public.contact_notes USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY contact_notes_insert ON public.contact_notes WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY contact_notes_select ON public.contact_notes USING (account_id = (SELECT public.member_account()));
ALTER POLICY contact_notes_update ON public.contact_notes USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY workspace_delete ON public.contact_notes USING (account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_insert ON public.contact_notes
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.read')) AND account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_update ON public.contact_notes
  USING (account_id = (SELECT public.permitted_account('contacts.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.write')));

-- contact_tags
DROP POLICY IF EXISTS contact_tags_modify ON public.contact_tags;
DROP POLICY IF EXISTS contact_tags_insert ON public.contact_tags;
DROP POLICY IF EXISTS contact_tags_update ON public.contact_tags;
DROP POLICY IF EXISTS contact_tags_delete ON public.contact_tags;
CREATE POLICY contact_tags_insert ON public.contact_tags FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY contact_tags_update ON public.contact_tags FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY contact_tags_delete ON public.contact_tags FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY contact_tags_select ON public.contact_tags
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.contact_tags
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))));
ALTER POLICY workspace_insert ON public.contact_tags
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.read')) AND c.account_id = (SELECT public.permitted_account('contacts.write'))));
ALTER POLICY workspace_read ON public.contact_tags
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.read'))));
ALTER POLICY workspace_update ON public.contact_tags
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))));

-- contact_tasks
ALTER POLICY contact_tasks_delete ON public.contact_tasks
  USING (account_id = (SELECT public.member_account())
    AND (created_by = (SELECT auth.uid()) OR account_id = (SELECT public.member_account('admin'))));
ALTER POLICY contact_tasks_insert ON public.contact_tasks
  WITH CHECK (account_id = (SELECT public.permitted_account('conversations.write')) AND created_by = (SELECT auth.uid())
    AND call_session_id IS NULL AND assigned_user_id IS NULL
    AND EXISTS (SELECT 1 FROM public.contacts c WHERE c.id = contact_tasks.contact_id AND c.account_id = contact_tasks.account_id)
    AND (conversation_id IS NULL OR EXISTS (SELECT 1 FROM public.conversations c
      WHERE c.id = contact_tasks.conversation_id AND c.account_id = contact_tasks.account_id AND c.contact_id = contact_tasks.contact_id)));
ALTER POLICY contact_tasks_select ON public.contact_tasks USING (account_id = (SELECT public.member_account()));
ALTER POLICY contact_tasks_update ON public.contact_tasks
  USING (account_id = (SELECT public.permitted_account('conversations.write'))
    AND (created_by = (SELECT auth.uid()) OR assigned_user_id = (SELECT auth.uid())
      OR account_id = (SELECT public.member_account('admin'))
      OR (call_session_id IS NOT NULL AND assigned_user_id IS NULL)));
ALTER POLICY workspace_delete ON public.contact_tasks USING (account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_insert ON public.contact_tasks
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.read')) AND account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_update ON public.contact_tasks
  USING (account_id = (SELECT public.permitted_account('contacts.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.write')));

-- contacts
ALTER POLICY contacts_delete ON public.contacts USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY contacts_insert ON public.contacts WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY contacts_select ON public.contacts USING (account_id = (SELECT public.member_account()));
ALTER POLICY contacts_update ON public.contacts USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY workspace_delete ON public.contacts USING (account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_insert ON public.contacts
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.read')) AND account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_update ON public.contacts
  USING (account_id = (SELECT public.permitted_account('contacts.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.write')));

-- conversations
ALTER POLICY conversations_delete ON public.conversations USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY conversations_insert ON public.conversations WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY conversations_select ON public.conversations USING (account_id = (SELECT public.member_account()));
ALTER POLICY conversations_update ON public.conversations USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY workspace_delete ON public.conversations USING (account_id = (SELECT public.permitted_account('conversations.write')));
ALTER POLICY workspace_insert ON public.conversations
  WITH CHECK (account_id = (SELECT public.permitted_account('conversations.read')) AND account_id = (SELECT public.permitted_account('conversations.write')));
ALTER POLICY workspace_update ON public.conversations
  USING (account_id = (SELECT public.permitted_account('conversations.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('conversations.write')));

-- custom_fields
ALTER POLICY custom_fields_delete ON public.custom_fields USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY custom_fields_insert ON public.custom_fields WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY custom_fields_select ON public.custom_fields USING (account_id = (SELECT public.member_account()));
ALTER POLICY custom_fields_update ON public.custom_fields USING (account_id = (SELECT public.member_account('admin')));

-- deals
ALTER POLICY deals_delete ON public.deals USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY deals_insert ON public.deals WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY deals_select ON public.deals USING (account_id = (SELECT public.member_account()));
ALTER POLICY deals_update ON public.deals USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY workspace_delete ON public.deals USING (account_id = (SELECT public.permitted_account('pipeline.write')));
ALTER POLICY workspace_insert ON public.deals
  WITH CHECK (account_id = (SELECT public.permitted_account('pipeline.read')) AND account_id = (SELECT public.permitted_account('pipeline.write')));
ALTER POLICY workspace_update ON public.deals
  USING (account_id = (SELECT public.permitted_account('pipeline.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('pipeline.write')));

-- flow_nodes
DROP POLICY IF EXISTS flow_nodes_modify ON public.flow_nodes;
DROP POLICY IF EXISTS flow_nodes_insert ON public.flow_nodes;
DROP POLICY IF EXISTS flow_nodes_update ON public.flow_nodes;
DROP POLICY IF EXISTS flow_nodes_delete ON public.flow_nodes;
CREATE POLICY flow_nodes_insert ON public.flow_nodes FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND f.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY flow_nodes_update ON public.flow_nodes FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND f.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY flow_nodes_delete ON public.flow_nodes FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND f.account_id = (SELECT public.member_account('admin'))));
ALTER POLICY flow_nodes_select ON public.flow_nodes
  USING (EXISTS (SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND f.account_id = (SELECT public.member_account())));

-- flow_run_events
ALTER POLICY flow_run_events_select ON public.flow_run_events
  USING (EXISTS (SELECT 1 FROM public.flow_runs r
    WHERE r.id = flow_run_events.flow_run_id AND r.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_read ON public.flow_run_events
  USING (EXISTS (SELECT 1 FROM public.flow_runs r
    WHERE r.id = flow_run_events.flow_run_id AND r.account_id = (SELECT public.permitted_account('conversations.read'))));

-- flow_runs
ALTER POLICY flow_runs_select ON public.flow_runs USING (account_id = (SELECT public.member_account()));

-- flows
ALTER POLICY flows_delete ON public.flows USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY flows_insert ON public.flows WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY flows_select ON public.flows USING (account_id = (SELECT public.member_account()));
ALTER POLICY flows_update ON public.flows USING (account_id = (SELECT public.member_account('admin')));

-- member_presence
ALTER POLICY member_presence_select ON public.member_presence USING (account_id = (SELECT public.member_account()));

-- message_reactions
DROP POLICY IF EXISTS message_reactions_modify ON public.message_reactions;
DROP POLICY IF EXISTS message_reactions_insert ON public.message_reactions;
DROP POLICY IF EXISTS message_reactions_update ON public.message_reactions;
DROP POLICY IF EXISTS message_reactions_delete ON public.message_reactions;
CREATE POLICY message_reactions_insert ON public.message_reactions FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY message_reactions_update ON public.message_reactions FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY message_reactions_delete ON public.message_reactions FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY message_reactions_select ON public.message_reactions
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.message_reactions
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))));
ALTER POLICY workspace_insert ON public.message_reactions
  WITH CHECK (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.read')) AND c.account_id = (SELECT public.permitted_account('conversations.write'))));
ALTER POLICY workspace_read ON public.message_reactions
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.read'))));
ALTER POLICY workspace_update ON public.message_reactions
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))));

-- message_templates
ALTER POLICY message_templates_delete ON public.message_templates USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY message_templates_insert ON public.message_templates WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY message_templates_select ON public.message_templates USING (account_id = (SELECT public.member_account()));
ALTER POLICY message_templates_update ON public.message_templates USING (account_id = (SELECT public.member_account('admin')));

-- messages
DROP POLICY IF EXISTS messages_modify ON public.messages;
DROP POLICY IF EXISTS messages_insert ON public.messages;
DROP POLICY IF EXISTS messages_update ON public.messages;
DROP POLICY IF EXISTS messages_delete ON public.messages;
CREATE POLICY messages_insert ON public.messages FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY messages_update ON public.messages FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY messages_delete ON public.messages FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY messages_select ON public.messages
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.messages
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))));
ALTER POLICY workspace_insert ON public.messages
  WITH CHECK (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.read')) AND c.account_id = (SELECT public.permitted_account('conversations.write'))));
ALTER POLICY workspace_update ON public.messages
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))));

-- notifications
ALTER POLICY notifications_select ON public.notifications USING (user_id = (SELECT auth.uid()));
ALTER POLICY notifications_update ON public.notifications
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
ALTER POLICY workspace_notification_read ON public.notifications
  USING (account_id = (SELECT public.member_account()) AND CASE
    WHEN type IN ('conversation_assigned', 'ai_handoff', 'incoming_message') THEN account_id = (SELECT public.permitted_account('conversations.read'))
    WHEN type = 'deal_assigned' THEN account_id = (SELECT public.permitted_account('pipeline.read'))
    WHEN type = 'missed_call' THEN account_id = (SELECT public.permitted_account('calls.control'))
    WHEN type = 'task_due' THEN account_id = (SELECT public.permitted_account('contacts.read'))
    ELSE true END);

-- pipeline_stages
DROP POLICY IF EXISTS pipeline_stages_modify ON public.pipeline_stages;
DROP POLICY IF EXISTS pipeline_stages_insert ON public.pipeline_stages;
DROP POLICY IF EXISTS pipeline_stages_update ON public.pipeline_stages;
DROP POLICY IF EXISTS pipeline_stages_delete ON public.pipeline_stages;
CREATE POLICY pipeline_stages_insert ON public.pipeline_stages FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY pipeline_stages_update ON public.pipeline_stages FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY pipeline_stages_delete ON public.pipeline_stages FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.member_account('admin'))));
ALTER POLICY pipeline_stages_select ON public.pipeline_stages
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.pipeline_stages
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.write'))));
ALTER POLICY workspace_insert ON public.pipeline_stages
  WITH CHECK (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.read')) AND p.account_id = (SELECT public.permitted_account('pipeline.write'))));
ALTER POLICY workspace_read ON public.pipeline_stages
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.read'))));
ALTER POLICY workspace_update ON public.pipeline_stages
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.write'))));

-- pipelines
ALTER POLICY pipelines_delete ON public.pipelines USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY pipelines_insert ON public.pipelines WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY pipelines_select ON public.pipelines USING (account_id = (SELECT public.member_account()));
ALTER POLICY pipelines_update ON public.pipelines USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY workspace_delete ON public.pipelines USING (account_id = (SELECT public.permitted_account('pipeline.write')));
ALTER POLICY workspace_insert ON public.pipelines
  WITH CHECK (account_id = (SELECT public.permitted_account('pipeline.read')) AND account_id = (SELECT public.permitted_account('pipeline.write')));
ALTER POLICY workspace_update ON public.pipelines
  USING (account_id = (SELECT public.permitted_account('pipeline.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('pipeline.write')));

-- profiles
ALTER POLICY profiles_select ON public.profiles
  USING (user_id = (SELECT auth.uid()) OR account_id = (SELECT public.member_account()));
ALTER POLICY profiles_update ON public.profiles
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
ALTER POLICY workspace_member_read ON public.profiles
  USING (user_id = (SELECT auth.uid()) OR account_id = (SELECT public.permitted_account('members.read')));

-- quick_replies
ALTER POLICY quick_replies_delete ON public.quick_replies USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY quick_replies_insert ON public.quick_replies WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY quick_replies_select ON public.quick_replies USING (account_id = (SELECT public.member_account()));
ALTER POLICY quick_replies_update ON public.quick_replies USING (account_id = (SELECT public.member_account('agent')));

-- tags
ALTER POLICY tags_delete ON public.tags USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY tags_insert ON public.tags WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY tags_select ON public.tags USING (account_id = (SELECT public.member_account()));
ALTER POLICY tags_update ON public.tags USING (account_id = (SELECT public.member_account('admin')));

-- tracked_links
ALTER POLICY tracked_links_delete ON public.tracked_links USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY tracked_links_insert ON public.tracked_links WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY tracked_links_select ON public.tracked_links USING (account_id = (SELECT public.member_account()));
ALTER POLICY tracked_links_update ON public.tracked_links USING (account_id = (SELECT public.member_account('admin')));

-- webhook_endpoints
ALTER POLICY webhook_endpoints_delete ON public.webhook_endpoints USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY webhook_endpoints_insert ON public.webhook_endpoints WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY webhook_endpoints_select ON public.webhook_endpoints USING (account_id = (SELECT public.member_account()));
ALTER POLICY webhook_endpoints_update ON public.webhook_endpoints USING (account_id = (SELECT public.member_account('admin')));

-- whatsapp_config
ALTER POLICY whatsapp_config_delete ON public.whatsapp_config USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY whatsapp_config_insert ON public.whatsapp_config WITH CHECK (account_id = (SELECT public.member_account('owner')));
ALTER POLICY whatsapp_config_select ON public.whatsapp_config USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY whatsapp_config_update ON public.whatsapp_config USING (account_id = (SELECT public.member_account('owner')));

-- ------------------------------------------------------------
-- Pasos de una automatización
-- ------------------------------------------------------------

-- Sustituye todos los pasos, o ninguno si uno no es válido. La aplicación
-- funciona sin ella: si falta, borra e inserta en dos llamadas.
CREATE OR REPLACE FUNCTION public.replace_automation_steps(p_automation uuid, p_steps jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- Dos guardados a la vez van uno detrás de otro.
  PERFORM 1 FROM public.automations WHERE id = p_automation FOR UPDATE;
  DELETE FROM public.automation_steps WHERE automation_id = p_automation;
  INSERT INTO public.automation_steps (id, automation_id, parent_step_id, branch, step_type, step_config, position)
  SELECT s.id, p_automation, s.parent_step_id, s.branch, s.step_type, s.step_config, s.position
  FROM jsonb_to_recordset(p_steps)
    AS s(id uuid, parent_step_id uuid, branch text, step_type text, step_config jsonb, position integer);
END;
$$;
REVOKE ALL ON FUNCTION public.replace_automation_steps(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_automation_steps(uuid, jsonb) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('082', 'supabase/migrations/082_policies_once_per_query.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
