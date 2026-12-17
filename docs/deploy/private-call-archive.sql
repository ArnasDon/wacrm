-- ============================================================
-- CRM — private-call-archive
-- Migration 089.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/private-call-archive.sql 089
--
-- HOW TO APPLY
--   1. Supabase Cloud -> SQL Editor -> New query.
--   2. Paste this whole file and run it.
--   3. THEN deploy the new app code (merge to main + redeploy).
--
-- Order matters, and this way round is the safe one: every change here
-- is additive (new tables, new columns with defaults), so the code
-- currently running in production keeps working against the new schema.
-- Deploying first would instead point the new code at tables that do
-- not exist yet.
--
-- Safe to re-run: tables use CREATE TABLE IF NOT EXISTS, columns use
-- ADD COLUMN IF NOT EXISTS, constraints and policies are dropped before
-- being recreated, and functions use CREATE OR REPLACE.
--
-- IF THE EDITOR STILL REPORTS A SYNTAX ERROR
--   It is splitting the script into statements and getting it wrong, not
--   objecting to the SQL. Run the file one section at a time: each
--   `-- ####` banner below starts a migration, and they are independent
--   in that order. The apostrophes in comments that caused this once
--   already are rewritten by the generator (see sanitize-comments.py).
-- ============================================================


-- ############################################################
-- ##  089_private_call_archive.sql
-- ############################################################

BEGIN;
SET LOCAL lock_timeout = '10s';

-- La copia de la llamada no depende de la vida de la ficha comercial.
CREATE TABLE IF NOT EXISTS public.call_transcript_archive (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  call_session_id uuid NOT NULL,
  live_session_id uuid REFERENCES public.call_sessions(id) ON DELETE SET NULL,
  contact_id uuid,
  conversation_id uuid,
  started_at timestamptz NOT NULL,
  duration_seconds integer,
  received_at timestamptz,
  state text NOT NULL CHECK (state IN ('available','partial','unavailable')),
  transcript_text text,
  original_json text CHECK (jsonb_typeof(original_json::jsonb) = 'object'),
  document_digest text,
  PRIMARY KEY (account_id, call_session_id)
);
ALTER TABLE public.call_transcript_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_transcript_archive FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON public.call_transcript_archive TO service_role;
CREATE INDEX IF NOT EXISTS call_archive_session ON public.call_transcript_archive(live_session_id);
CREATE INDEX IF NOT EXISTS call_archive_date ON public.call_transcript_archive(account_id, started_at, call_session_id);
CREATE INDEX IF NOT EXISTS call_archive_chat ON public.call_transcript_archive(account_id, conversation_id);

-- El disparador mueve el original al archivo en la misma transacción.
ALTER TABLE public.call_transcripts ADD COLUMN IF NOT EXISTS original_json text;
CREATE OR REPLACE FUNCTION public.archive_call_document() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.state = 'deleted' THEN
    DELETE FROM public.call_transcript_archive
      WHERE account_id = NEW.account_id AND call_session_id = NEW.call_session_id;
    NEW.original_json := NULL;
  ELSIF NEW.state IN ('available','partial','unavailable') AND
        (NEW.transcript_text IS NOT NULL OR NEW.original_json IS NOT NULL) THEN
    INSERT INTO public.call_transcript_archive
      (account_id, call_session_id, live_session_id, contact_id, conversation_id, started_at,
       duration_seconds, received_at, state, transcript_text, original_json, document_digest)
    SELECT s.account_id, s.id, s.id, s.contact_id, s.conversation_id, s.created_at,
           s.duration_seconds, NEW.received_at, NEW.state, NEW.transcript_text, NEW.original_json,
           CASE WHEN TG_OP = 'UPDATE' THEN OLD.media_digest ELSE NEW.media_digest END
      FROM public.call_sessions s
      WHERE s.account_id = NEW.account_id AND s.id = NEW.call_session_id
    ON CONFLICT (account_id, call_session_id) DO NOTHING;
    IF NOT EXISTS (SELECT FROM public.call_transcript_archive
      WHERE account_id = NEW.account_id AND call_session_id = NEW.call_session_id)
      THEN RAISE EXCEPTION 'No se encontró la sesión de la empresa'; END IF;
    IF NEW.original_json IS NOT NULL THEN
      NEW.transcript_text := NULL;
      NEW.summary_state := 'idle';
      NEW.summary_text := NULL;
    END IF;
    NEW.original_json := NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.archive_call_document() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.archive_call_document() TO service_role;
DROP TRIGGER IF EXISTS archive_call_document ON public.call_transcripts;
CREATE TRIGGER archive_call_document BEFORE INSERT OR UPDATE OF state, original_json ON public.call_transcripts
FOR EACH ROW EXECUTE FUNCTION public.archive_call_document();

UPDATE public.call_transcripts SET summary_state = 'idle' WHERE summary_state = 'pending';
INSERT INTO public.call_transcript_archive
  (account_id, call_session_id, live_session_id, contact_id, conversation_id, started_at,
   duration_seconds, received_at, state, transcript_text)
SELECT s.account_id, s.id, s.id, s.contact_id, s.conversation_id, s.created_at,
       s.duration_seconds, t.received_at, t.state, t.transcript_text
FROM public.call_transcripts t JOIN public.call_sessions s
  ON s.account_id = t.account_id AND s.id = t.call_session_id
WHERE t.state IN ('available','partial','unavailable') AND t.transcript_text IS NOT NULL
ON CONFLICT (account_id, call_session_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.erase_call_document(p_account uuid, p_session uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.call_transcripts SET state = 'deleted', transcript_text = NULL, summary_text = NULL,
    media_id = NULL, media_digest = NULL, summary_state = 'idle', deleted_at = now()
    WHERE account_id = p_account AND call_session_id = p_session AND state <> 'deleted';
  IF FOUND THEN RETURN true; END IF;
  DELETE FROM public.call_transcript_archive WHERE account_id = p_account AND call_session_id = p_session;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.erase_call_document(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.erase_call_document(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.opt_in_call_transcription(p_account uuid, p_call uuid, p_contact uuid)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE consent public.call_transcription_consents;
BEGIN
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.call_sessions s JOIN public.call_workspace_settings w
      ON w.account_id = s.account_id AND w.phone_number_id = s.phone_number_id
    WHERE s.id = p_call AND s.account_id = p_account AND s.contact_id = p_contact
      AND s.direction = 'USER_INITIATED' AND w.transcription_enabled AND NOT s.transcription_skipped AND s.status = 'claimed'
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
REVOKE ALL ON FUNCTION public.opt_in_call_transcription(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.opt_in_call_transcription(uuid,uuid,uuid) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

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
  ('089', 'docs/deploy/private-call-archive.sql')
ON CONFLICT (version) DO NOTHING;
SELECT
  EXISTS (SELECT 1 FROM public.schema_release WHERE version = '089') AS registrada,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.call_transcript_archive'::regclass) AS aislamiento,
  NOT has_table_privilege('authenticated','public.call_transcript_archive','SELECT') AND
  NOT has_table_privilege('anon','public.call_transcript_archive','SELECT') AS archivo_privado,
  NOT has_function_privilege('authenticated','public.erase_call_document(uuid,uuid)','EXECUTE') AND
  NOT has_function_privilege('anon','public.erase_call_document(uuid,uuid)','EXECUTE') AS borrado_privado,
  EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.call_transcripts'::regclass
    AND tgname = 'archive_call_document' AND tgenabled = 'O') AS captura,
  position('USER_INITIATED' IN pg_get_functiondef('public.opt_in_call_transcription(uuid,uuid,uuid)'::regprocedure)) > 0 AS solo_entrantes,
  NOT EXISTS (SELECT FROM public.call_transcripts WHERE summary_state = 'pending') AS sin_resumenes_pendientes;
