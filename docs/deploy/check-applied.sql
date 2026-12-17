-- ============================================================
-- CRM — which schema releases are already applied?
--
-- There is no migration runner in this setup: the bundles under
-- docs/deploy/ are pasted into the Supabase SQL editor by hand, and
-- nothing records that they ran. So before a deploy the only honest
-- answer to "did I already apply that one?" comes from looking at the
-- schema itself.
--
-- Paste this into Supabase Cloud -> SQL Editor and run it. Every row
-- should read APPLIED before you redeploy the matching code.
--
-- DOS COLUMNAS, DOS PREGUNTAS DISTINTAS (P0-SEC-07)
--
--   status    -- que hay REALMENTE en el esquema, mirando el catalogo
--   registro  -- que dice el registro que alguien aplico
--
-- Se ensenan juntas porque lo interesante es cuando NO coinciden:
--
--   APPLIED + sin registrar  El objeto esta pero nadie anoto el bundle.
--                            Normal en proyectos anteriores al registro
--                            (la 053 rellena lo que puede comprobar).
--                            En un proyecto reciente significa que el
--                            editor corto el script antes del final.
--
--   MISSING + registrado     El peor caso, y el que este cruce existe
--                            para cazar: alguien lo dio por aplicado y
--                            no lo esta. Un script cortado a la mitad
--                            deja justo esto.
--
-- Casi read-only: crea `schema_release` si falta, porque un proyecto
-- anterior a la 053 no la tiene y sin ella este script no correria.
-- Crear una tabla de metadatos vacia es inocuo; no toca ningun dato.
-- ============================================================

-- El arranque del propio registro. Identico al bloque que lleva cada
-- bundle al final.
CREATE TABLE IF NOT EXISTS public.schema_release (
  version TEXT PRIMARY KEY,
  bundle TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  applied_by TEXT NOT NULL DEFAULT current_user
);
ALTER TABLE public.schema_release ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.schema_release FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.schema_release TO service_role;

WITH checks AS (
  SELECT
    '055 AI attachment settings' AS release,
    (SELECT count(*) = 9 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'ai_configs'
        AND column_name IN (
          'context_messages', 'reply_read_images', 'reply_read_pdfs',
          'summary_read_images', 'summary_read_pdfs', 'summary_on_close',
          'summary_daily_enabled', 'summary_daily_time', 'summary_time_zone'
        ))
      AND EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.ai_configs'::regclass
          AND conname = 'ai_configs_auto_reply_max_per_conversation_check'
          AND pg_get_constraintdef(oid) LIKE '%50%'
      ) AS ok,
    'docs/deploy/ai-attachments-summaries.sql' AS bundle
  UNION ALL
  SELECT
    '056 AI conversation summaries',
    to_regclass('public.ai_conversation_summaries') IS NOT NULL
      AND to_regclass('public.ai_summary_content_versions') IS NOT NULL
      AND to_regprocedure('public.claim_ai_summary_job()') IS NOT NULL
      AND to_regprocedure('public.enqueue_ai_summary_job(uuid)') IS NOT NULL,
    'docs/deploy/ai-attachments-summaries.sql'
  UNION ALL
  SELECT
    '057 AI summary scheduling',
    to_regclass('public.ai_summary_daily_state') IS NOT NULL
      AND to_regprocedure('public.enqueue_due_ai_summary_jobs(timestamptz,integer)') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE NOT tgisinternal AND tgrelid = 'public.conversations'::regclass
          AND tgname = 'enqueue_ai_summary_on_close'
      ),
    'docs/deploy/ai-attachments-summaries.sql'
  UNION ALL
  SELECT
    '058 WhatsApp media lookup',
    to_regclass('public.idx_messages_whatsapp_media_url') IS NOT NULL,
    'docs/deploy/ai-attachments-summaries.sql'
  UNION ALL
  SELECT
    '054 inbox read state' AS release,
    to_regprocedure('public.acknowledge_inbox_messages(uuid,uuid[])') IS NOT NULL
      AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='messages' AND column_name='inbox_unread')
      AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='conversations' AND column_name='unread_revision')
      AND (SELECT count(*) = 3 FROM pg_trigger WHERE NOT tgisinternal AND tgrelid='public.messages'::regclass AND tgname IN ('inbox_message_insert','inbox_message_update','inbox_message_delete')) AS ok,
    'docs/deploy/inbox-read-state.sql' AS bundle
  UNION ALL
  SELECT
    -- The two de-dup indexes are what stop one customer from
    -- fragmenting into a wall of duplicate contacts and threads. They
    -- predate this file, so a production DB set up before it can be
    -- missing them with nothing to say so — which is exactly how it
    -- went unnoticed. Check them first.
    '022 contact phone dedup' AS release,
    EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_name = 'contacts' AND column_name = 'phone_normalized')
      AND to_regclass('public.idx_contacts_account_phone_normalized') IS NOT NULL
      AS ok,
    'docs/deploy/inbox-dedup.sql' AS bundle
  UNION ALL
  SELECT
    '036 conversation dedup',
    to_regclass('public.idx_conversations_account_contact') IS NOT NULL,
    'docs/deploy/inbox-dedup.sql'
  UNION ALL
  SELECT
    -- 046 repairs merge_duplicate_contacts(), which 036 silently broke:
    -- with both applied, merging any contact group that holds more than
    -- one conversation dies on idx_conversations_account_contact. The
    -- extracted core is the only trace it leaves.
    '046 contact merge fix',
    to_regprocedure('public.merge_contact_group(uuid[])') IS NOT NULL,
    'docs/deploy/fix-contact-merge.sql'
  UNION ALL
  SELECT
    '037 attribution',
    to_regclass('public.attribution_events') IS NOT NULL
      AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'contacts' AND column_name = 'source'),
    'docs/deploy/ads-attribution.sql'
  UNION ALL
  SELECT
    '038 ad platforms',
    to_regclass('public.ad_accounts') IS NOT NULL
      AND to_regclass('public.ad_campaigns') IS NOT NULL
      AND to_regclass('public.ad_metrics_daily') IS NOT NULL,
    'docs/deploy/ads-attribution.sql'
  UNION ALL
  SELECT
    '039 deal closed_at',
    EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_name = 'deals' AND column_name = 'closed_at'),
    'docs/deploy/ads-attribution.sql'
  UNION ALL
  SELECT
    '040 tracked links',
    to_regclass('public.tracked_links') IS NOT NULL,
    'docs/deploy/ads-attribution.sql'
  UNION ALL
  SELECT
    -- 041 adds no table or column: it only widens the notifications
    -- type CHECK to accept 'deal_assigned', so the constraint body is
    -- the only trace it leaves.
    '041 deal assignment',
    EXISTS (SELECT 1 FROM pg_constraint
            WHERE conname = 'notifications_type_check'
              AND pg_get_constraintdef(oid) LIKE '%deal_assigned%'),
    'docs/deploy/ads-attribution.sql'
  UNION ALL
  SELECT
    '042 ads hardening',
    EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_name = 'ad_entities' AND column_name = 'attempts')
      AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'ad_accounts' AND column_name = 'timezone'),
    'docs/deploy/ads-attribution.sql'
  UNION ALL
  SELECT
    '043 branding',
    EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_name = 'accounts' AND column_name = 'brand_name')
      AND EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'brand-assets'),
    'docs/deploy/branding.sql'
  UNION ALL
  SELECT
    '044 meta app per account',
    EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_name = 'whatsapp_config' AND column_name = 'webhook_token')
      AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'whatsapp_config' AND column_name = 'meta_app_secret_encrypted'),
    'docs/deploy/meta-app-per-account.sql'
  UNION ALL
  SELECT
    -- 045 tightens conversations_delete to owner-only and rewrites
    -- deals_conversation_id_fkey to ON DELETE SET NULL so a delete no
    -- longer fails against a linked deal — the FK action is the trace
    -- that's cheap to check from the catalog.
    '045 conversation owner delete',
    EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'deals_conversation_id_fkey'
        AND confdeltype = 'n'
    ),
    'docs/deploy/conversation-delete.sql'
  UNION ALL
  SELECT
    '047 owner-only settings',
    NOT EXISTS (
      SELECT 1 FROM information_schema.column_privileges
      WHERE grantee = 'authenticated'
        AND table_name = 'accounts'
        AND column_name = 'brand_name'
        AND privilege_type = 'UPDATE'
    ),
    'docs/deploy/owner-only-settings.sql'
  UNION ALL
  SELECT
    '048 brand display',
    EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_name = 'accounts' AND column_name = 'brand_display_mode')
      AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'accounts' AND column_name = 'brand_logo_size'),
    'docs/deploy/brand-display.sql'
  UNION ALL
  SELECT
    '049 contact tasks',
    to_regclass('public.contact_tasks') IS NOT NULL
      AND to_regprocedure('public.process_due_tasks()') IS NOT NULL,
    'docs/deploy/contact-tasks.sql'
  UNION ALL
  SELECT
    '050 calls',
    to_regclass('public.call_sessions') IS NOT NULL
      AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'messages' AND column_name = 'call_outcome'),
    'docs/deploy/calls.sql'
  UNION ALL
  SELECT
    -- 051 is the one the app reads on EVERY page load (the account
    -- theme/mode the whole team shares). Missing it does not just
    -- disable appearance: the account select asks for these columns,
    -- fails, and the client falls back to a narrower column list — which
    -- is how a missing 051 also blanked brand_name / logo_url in the
    -- sidebar. The fallback is now progressive, but this row is still
    -- the fastest way to see the real cause.
    '051 account appearance',
    EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_name = 'accounts' AND column_name = 'theme')
      AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'accounts' AND column_name = 'mode'),
    'docs/deploy/account-appearance.sql'
  UNION ALL
  SELECT
    -- 034 stops the browser client from writing its own account_role /
    -- account_id. Without it a `viewer` promotes itself to `owner`, or
    -- moves into another tenant, with one PATCH -- both slip past the
    -- RLS policy because `user_id` never changes, and RLS constrains
    -- WHICH ROWS you may write, not WHICH COLUMNS.
    --
    -- This row exists because 034's own header admitted it had "not
    -- been run against a live database". It has now: see
    -- e2e/privilege-columns.spec.ts, and the manual PATCH below.
    --
    -- Both halves are checked. A trigger whose function was replaced by
    -- something inert would still show up in pg_trigger, so the guard
    -- clause inside the function is checked too.
    '034 profile privilege columns',
    EXISTS (
      SELECT 1 FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE NOT t.tgisinternal
        AND n.nspname = 'public' AND c.relname = 'profiles'
        AND t.tgname = 'enforce_profile_privilege_columns'
    )
    AND EXISTS (
      SELECT 1 FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname = 'enforce_profile_privilege_columns'
        AND p.prosrc LIKE '%account_role%'
        AND p.prosrc LIKE '%current_user%'
    ),
    'docs/deploy/profile-privilege-columns.sql'
  UNION ALL
  SELECT
    -- 052 is the only row here that checks an ABSENCE, and it is the
    -- one worth reading twice.
    --
    -- Postgres grants EXECUTE to PUBLIC on every function it creates,
    -- with nobody writing a line. A SECURITY DEFINER function bypasses
    -- RLS by design. Together that means any such function nobody
    -- revoked by hand is an RLS-bypassing write reachable with the
    -- `anon` key -- the one that ships inside the browser bundle.
    --
    -- Measured before the fix: a single anonymous POST to
    -- rpc/record_webhook_failure flipped another tenant's webhook
    -- endpoint from is_active=true to false.
    --
    -- MISSING here is not cosmetic drift. It means that project is
    -- currently exposed.
    '052 revoke EXECUTE from PUBLIC',
    NOT EXISTS (
      SELECT 1
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.prosecdef
        AND has_function_privilege('public', p.oid, 'EXECUTE')
    ),
    'docs/deploy/revoke-public-execute.sql'
  UNION ALL
  SELECT
    '059 call integrity',
    EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'call_sessions' AND column_name = 'phone_number_id')
      AND to_regprocedure('public.finish_whatsapp_call(uuid,text,text,uuid,uuid,integer,timestamptz,text,text)') IS NOT NULL,
    'docs/deploy/wacrm-next-2-main.sql'
  UNION ALL
  SELECT
    -- 060 va en su propio archivo: el valor del enum tiene que quedar
    -- confirmado antes de que la 061 lo use.
    '060 supervisor role',
    EXISTS (SELECT 1 FROM pg_enum
            WHERE enumtypid = 'public.account_role_enum'::regtype AND enumlabel = 'supervisor'),
    'docs/deploy/wacrm-next-1-role.sql'
  UNION ALL
  SELECT
    -- La politica de whatsapp_config es la que rompe el codigo anterior;
    -- si falta, la credencial sigue siendo legible por todo el equipo.
    '061 workspace permissions',
    to_regprocedure('public.has_account_permission(uuid,text)') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'whatsapp_config'
              AND policyname = 'whatsapp_config_select' AND qual LIKE '%owner%')
      AND EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'notifications' AND policyname = 'workspace_notification_read'),
    'docs/deploy/wacrm-next-2-main.sql'
  UNION ALL
  SELECT
    '062 AI continuity',
    EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'conversations' AND column_name = 'ai_pause_reason')
      AND to_regprocedure('public.finish_ai_handoff(uuid,uuid,uuid,text,text,uuid)') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal
            AND tgrelid = 'public.conversations'::regclass AND tgname = 'audit_ai_conversation_state'),
    'docs/deploy/wacrm-next-2-main.sql'
  UNION ALL
  SELECT
    '063 learning and memory',
    to_regclass('public.ai_contact_memory') IS NOT NULL
      AND to_regclass('public.ai_learning_proposals') IS NOT NULL
      AND to_regprocedure('public.remember_ai_contact(uuid,uuid,text,jsonb,timestamptz)') IS NOT NULL,
    'docs/deploy/wacrm-next-2-main.sql'
  UNION ALL
  SELECT
    '064 AI privacy',
    to_regprocedure('public.prune_expired_ai_memory()') IS NOT NULL,
    'docs/deploy/wacrm-next-2-main.sql'
  UNION ALL
  SELECT
    '065 call distribution',
    to_regclass('public.call_workspace_settings') IS NOT NULL
      AND to_regprocedure('public.escalate_whatsapp_call(uuid,uuid)') IS NOT NULL,
    'docs/deploy/wacrm-next-2-main.sql'
  UNION ALL
  SELECT
    '066 call transcripts',
    to_regclass('public.call_transcripts') IS NOT NULL
      AND to_regprocedure('public.opt_in_call_transcription(uuid,uuid,uuid)') IS NOT NULL,
    'docs/deploy/wacrm-next-2-main.sql'
  UNION ALL
  SELECT
    '067 call access',
    to_regclass('public.whatsapp_call_grants') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'messages' AND policyname = 'call_message_read'),
    'docs/deploy/wacrm-next-2-main.sql'
  UNION ALL
  SELECT
    '068 web push',
    to_regclass('public.web_push_subscriptions') IS NOT NULL
      AND to_regprocedure('public.web_push_recipients(uuid,uuid[],text)') IS NOT NULL,
    'docs/deploy/wacrm-next-2-main.sql'
  UNION ALL
  SELECT
    '069 inbox snooze',
    EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'conversations' AND column_name = 'snoozed_until')
      AND to_regprocedure('public.reopen_due_conversations()') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal
            AND tgrelid = 'public.messages'::regclass AND tgname = 'update_inbox_message_direction'),
    'docs/deploy/wacrm-next-2-main.sql'
  UNION ALL
  SELECT
    -- MISSING aqui significa que el alta de perfiles o el listado de
    -- archivos siguen como antes: aplicar antes de publicar nada.
    '070 tenant isolation',
    NOT EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'profiles_insert')
      AND NOT EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'storage' AND tablename = 'objects'
              AND policyname IN ('Avatars are publicly readable', 'Flow media is publicly readable', 'Chat media is publicly readable'))
      AND EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'whatsapp_config'
              AND column_name = 'webhook_token' AND column_default IS NOT NULL),
    'supabase/migrations/070_tenant_isolation.sql'
  UNION ALL
  SELECT
    '071 member offboarding',
    EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname = 'remove_account_member' AND p.prosrc LIKE '%api_keys%'),
    'supabase/migrations/071_member_offboarding.sql'
  UNION ALL
  SELECT
    -- Va DESPUES de desplegar: MISSING es normal hasta entonces.
    '072 broadcast and flow roles',
    NOT has_table_privilege('authenticated', 'public.flows', 'UPDATE')
      AND EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'broadcasts'
              AND policyname = 'broadcasts_insert' AND with_check LIKE '%admin%'),
    'supabase/migrations/072_broadcast_flow_roles.sql'
  UNION ALL
  SELECT
    '073 tenant references',
    (SELECT count(*) = 12 FROM pg_trigger WHERE NOT tgisinternal AND tgname = 'enforce_same_account')
      AND NOT EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Brand assets are publicly readable'),
    'supabase/migrations/073_tenant_references.sql'
  UNION ALL
  SELECT
    -- Va DESPUES de desplegar y con la instalacion anterior apagada:
    -- MISSING es normal hasta entonces.
    '074 server only writes',
    NOT has_table_privilege('authenticated', 'public.messages', 'INSERT, UPDATE, DELETE')
      AND NOT has_table_privilege('authenticated', 'public.whatsapp_config', 'INSERT, UPDATE, DELETE'),
    'supabase/migrations/074_server_only_writes.sql'
  UNION ALL
  SELECT
    -- Sin ella la aplicacion nueva no guarda los mensajes entrantes.
    '075 inbound integrity',
    to_regclass('public.pending_message_statuses') IS NOT NULL
      AND to_regprocedure('public.record_inbound_message(uuid,uuid,text,timestamptz,text,text,text,text,uuid,text)') IS NOT NULL,
    'supabase/migrations/075_inbound_integrity.sql'
  UNION ALL
  SELECT
    '076 predictable AI',
    to_regprocedure('public.transfer_ai_request(uuid,uuid,uuid,text,timestamptz,text,text,uuid)') IS NOT NULL
      AND EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'ai_reply_dispatches' AND column_name = 'outcome'),
    'supabase/migrations/076_predictable_ai.sql'
  UNION ALL
  SELECT
    '077 notification texts',
    EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'data'),
    'supabase/migrations/077_notification_texts.sql'
  UNION ALL
  SELECT
    '078 background jobs',
    to_regclass('public.background_jobs') IS NOT NULL
      AND to_regclass('public.account_job_settings') IS NOT NULL,
    'supabase/migrations/078_background_jobs.sql'
  UNION ALL
  SELECT
    '079 server campaigns',
    to_regclass('public.broadcast_opt_outs') IS NOT NULL
      AND to_regclass('public.send_requests') IS NOT NULL
      AND to_regprocedure('public.claim_broadcast_recipient(uuid,uuid)') IS NOT NULL,
    'supabase/migrations/079_server_campaigns.sql'
  UNION ALL
  SELECT
    '080 engine integrity',
    EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'accounts' AND column_name = 'timezone')
      AND EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'automation_pending_executions' AND column_name = 'stop_at_step_id'),
    'supabase/migrations/080_engine_integrity.sql'
  UNION ALL
  SELECT
    '081 operations',
    to_regclass('public.audit_log') IS NOT NULL
      AND to_regprocedure('public.operations_snapshot()') IS NOT NULL,
    'supabase/migrations/081_operations.sql'
  UNION ALL
  SELECT
    '082 policies once per query',
    to_regprocedure('public.member_account(public.account_role_enum)') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'contacts' AND qual LIKE '%member_account%'),
    'supabase/migrations/082_policies_once_per_query.sql'
  UNION ALL
  SELECT
    '083 list and reference indexes',
    to_regclass('public.idx_messages_conversation_recent') IS NOT NULL
      AND to_regclass('public.idx_conversations_account_recent') IS NOT NULL,
    'supabase/migrations/083_list_and_reference_indexes.sql'
  UNION ALL
  SELECT
    '084 reports and inbox',
    to_regprocedure('public.dashboard_metrics()') IS NOT NULL
      AND to_regprocedure('public.inbox_pulse(timestamptz)') IS NOT NULL,
    'supabase/migrations/084_reports_and_inbox.sql'
  UNION ALL
  SELECT
    '085 data lifecycle',
    to_regprocedure('public.unused_chat_media(uuid, text[])') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'clear_contact_traces'),
    'supabase/migrations/085_data_lifecycle.sql'
  UNION ALL
  SELECT
    '086 whatsapp user id',
    EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'contacts' AND column_name = 'wa_user_id')
      AND to_regclass('public.idx_contacts_account_wa_user') IS NOT NULL,
    'supabase/migrations/086_whatsapp_user_id.sql'
  UNION ALL
  SELECT
    '087 conversation ads',
    to_regclass('public.conversation_ads') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'attribution_event_ad'),
    'supabase/migrations/087_conversation_ads.sql'
  UNION ALL
  SELECT
    '088 ai notes on request',
    to_regclass('public.ai_summary_runs') IS NOT NULL
      AND to_regprocedure('public.fail_manual_ai_summary(uuid, uuid, text, boolean, boolean)') IS NOT NULL,
    'supabase/migrations/088_ai_notes_on_request.sql'
  UNION ALL
  SELECT
    -- No es una migracion: es el cierre que queda pendiente mientras la
    -- aplicacion anterior siga usando esta base. MISSING aqui es normal
    -- durante la transicion y no debe serlo despues. Comprueba ausencias:
    -- nadie con sesion, salvo el owner en WhatsApp, lee una credencial.
    -- Tambien sale MISSING antes de la 061, y en local tras db reset.
    '~ cierre de credenciales',
    NOT has_column_privilege('authenticated', 'public.ai_configs', 'api_key', 'SELECT')
      AND NOT has_column_privilege('authenticated', 'public.ad_accounts', 'access_token_encrypted', 'SELECT')
      AND NOT has_column_privilege('authenticated', 'public.call_sessions', 'offer_sdp', 'SELECT')
      AND NOT EXISTS (SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'whatsapp_config'
              AND policyname = 'whatsapp_config_select_compat'),
    'docs/deploy/wacrm-next-4-compat-close.sql'
)
SELECT
  c.release,
  CASE WHEN c.ok THEN 'APPLIED' ELSE 'MISSING -> run the bundle' END AS status,
  CASE
    WHEN r.version IS NOT NULL
      THEN 'registrado ' || to_char(r.applied_at, 'YYYY-MM-DD')
    WHEN c.ok THEN 'sin registrar'
    ELSE '-'
  END AS registro,
  c.bundle
FROM checks c
-- El numero al principio del nombre de la fila ('052 revoke ...') es la
-- version, que es como se registra cada migracion.
LEFT JOIN public.schema_release r
  ON r.version = substring(c.release from '^[0-9]{3}')
ORDER BY c.release;

-- ============================================================
-- Y el registro completo, incluidas las migraciones que este script no
-- comprueba una por una. Si esta vacio en un proyecto vivo, es que
-- nunca se aplico un bundle desde que existe el registro.
-- ============================================================
SELECT version, bundle, to_char(applied_at, 'YYYY-MM-DD HH24:MI') AS applied_at, applied_by
FROM public.schema_release
ORDER BY version;

-- ============================================================
-- APPLIED IS NOT THE SAME AS WORKING -- the one manual check
--
-- Every row above asks the catalog whether an object exists. For 034
-- that is necessary and not sufficient: a trigger can be present and
-- still not stop the attack (wrong role name in the guard, a policy
-- that shadows it, a PostgREST connection that does not run as
-- `authenticated`). The only honest confirmation is to try the attack.
--
-- Do this ONCE per client project, right after applying, with a real
-- non-owner user of that project signed in to the app. Take their
-- access token from the browser (Application -> Cookies, the
-- `sb-<ref>-auth-token` value) and run:
--
--   curl -i -X PATCH \
--     "https://<ref>.supabase.co/rest/v1/profiles?user_id=eq.<their-uuid>" \
--     -H "apikey: <ANON_KEY>" \
--     -H "Authorization: Bearer <THEIR_ACCESS_TOKEN>" \
--     -H "Content-Type: application/json" \
--     -d '{"account_role":"owner"}'
--
-- MUST return 403 with code 42501 and the message about the member /
-- invitation RPCs. Then confirm the legitimate path still works:
--
--   ... -d '{"full_name":"Same Name"}'      -> 204
--
-- If the first one returns 204, that project is exposed: any user with
-- a session can make themselves owner. Stop and fix before deploying.
--
-- Measured against the local stack (2026-09-09): 403/42501 for the
-- promotion, 403/42501 for the tenant hop, 204 for the name change,
-- 204 for `set_member_role` called by an owner.
-- ============================================================

