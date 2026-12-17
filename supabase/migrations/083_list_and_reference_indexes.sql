-- ============================================================
-- 083_list_and_reference_indexes
--
--   1. Índices con el orden de las listas: hilo, bandeja, contactos y panel
--      (DB-002). Sin ellos cada página lee y ordena la tabla entera.
--   2. Índices de las columnas que apuntan a un contacto, una conversación o
--      un mensaje, que se recorren al entrar un mensaje y al borrar (DB-003).
--   3. Fuera seis índices que son el principio de otro (DB-007).
--   4. Una reacción la escribe solo su autor (REACTIONS-OWNER).
--
-- CUÁNDO: ANTES de desplegar, y antes de la 082. Las versiones anteriores de
-- la aplicación funcionan igual. Idempotente.
--
-- EN UNA INSTALACIÓN CON DATOS no ejecutar este archivo (DB-006): crear un
-- índice impide escribir en la tabla mientras dura, y aquí todos comparten
-- transacción. Ejecutar sus sentencias de una en una, fuera de transacción y
-- con CONCURRENTLY (`CREATE INDEX CONCURRENTLY IF NOT EXISTS …`, `DROP INDEX
-- CONCURRENTLY IF EXISTS …`); comprobar que ninguno quedó inválido
-- (`SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid`) y, al
-- final, este archivo, que entonces solo añade el punto 4 y lo registra. Con
-- la base vacía, tal cual.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- Con un índice a medias, `IF NOT EXISTS` lo daría por bueno.
DO $$
DECLARE v_invalid text;
BEGIN
  SELECT string_agg(i.indexrelid::regclass::text, ', ') INTO v_invalid
  FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
  WHERE c.relnamespace = 'public'::regnamespace AND NOT i.indisvalid;
  IF v_invalid IS NOT NULL THEN
    RAISE EXCEPTION '083: índices a medias: %', v_invalid USING HINT = 'DROP INDEX CONCURRENTLY y crearlos otra vez.';
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 1. Orden de las listas
-- ------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_messages_conversation_recent ON public.messages (conversation_id, created_at DESC, id DESC);
-- Panel: lo último y lo de los últimos días, sin recorrer el histórico.
CREATE INDEX IF NOT EXISTS idx_messages_created ON public.messages (created_at);
CREATE INDEX IF NOT EXISTS idx_contacts_account_recent ON public.contacts (account_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_account_recent ON public.conversations (account_id, last_message_at DESC NULLS LAST, id DESC);
CREATE INDEX IF NOT EXISTS idx_automation_logs_account_recent ON public.automation_logs (account_id, created_at DESC);

-- ------------------------------------------------------------
-- 2. Referencias
-- ------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_contact ON public.broadcast_recipients (contact_id);
CREATE INDEX IF NOT EXISTS idx_deals_contact ON public.deals (contact_id);
CREATE INDEX IF NOT EXISTS idx_notifications_contact ON public.notifications (contact_id);
CREATE INDEX IF NOT EXISTS idx_notifications_conversation ON public.notifications (conversation_id);
CREATE INDEX IF NOT EXISTS idx_contact_notes_contact ON public.contact_notes (contact_id);
CREATE INDEX IF NOT EXISTS idx_automation_logs_contact ON public.automation_logs (contact_id);
-- Al borrar una conversación se busca aquí por cada uno de sus mensajes.
CREATE INDEX IF NOT EXISTS idx_flow_runs_last_prompt ON public.flow_runs (last_prompt_message_id) WHERE last_prompt_message_id IS NOT NULL;

-- ------------------------------------------------------------
-- 3. Repetidos. Entre paréntesis, los que hacen su trabajo.
-- ------------------------------------------------------------

-- (idx_messages_summary_conversation, idx_messages_conversation_recent)
DROP INDEX IF EXISTS public.idx_messages_conversation;
-- (idx_contacts_account_source, idx_contacts_account_recent)
DROP INDEX IF EXISTS public.idx_contacts_account;
-- (idx_conversations_ai_summary_scan, idx_conversations_account_recent)
DROP INDEX IF EXISTS public.idx_conversations_account;
-- (contact_tags_contact_id_tag_id_key)
DROP INDEX IF EXISTS public.idx_contact_tags_contact;
-- (idx_broadcast_recipients_broadcast_status)
DROP INDEX IF EXISTS public.idx_broadcast_recipients_broadcast;
-- (idx_automation_logs_account_recent)
DROP INDEX IF EXISTS public.idx_automation_logs_account;

-- ------------------------------------------------------------
-- 4. Reacciones: cada persona, las suyas. Las del cliente las guarda el
--    servidor al recibirlas de WhatsApp. Se suma a las reglas de empresa y de
--    permisos, y leerlas no cambia.
-- ------------------------------------------------------------

DROP POLICY IF EXISTS own_reaction_insert ON public.message_reactions;
CREATE POLICY own_reaction_insert ON public.message_reactions AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (actor_type = 'agent' AND actor_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS own_reaction_update ON public.message_reactions;
CREATE POLICY own_reaction_update ON public.message_reactions AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (actor_type = 'agent' AND actor_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS own_reaction_delete ON public.message_reactions;
CREATE POLICY own_reaction_delete ON public.message_reactions AS RESTRICTIVE FOR DELETE TO authenticated
  USING (actor_type = 'agent' AND actor_id = (SELECT auth.uid()));

INSERT INTO public.schema_release (version, bundle)
VALUES ('083', 'supabase/migrations/083_list_and_reference_indexes.sql')
ON CONFLICT (version) DO NOTHING;
