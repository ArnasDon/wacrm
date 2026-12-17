-- ============================================================
-- LOCAL DEVELOPMENT SEED — never runs against production
--
-- `supabase start` / `supabase db reset` applies this after the
-- migrations. Production is migrated by hand in the Supabase Cloud
-- SQL editor and never sees this file.
--
-- Two jobs:
--   1. Grant the API roles access to the tables the migrations create
--      (Supabase Cloud does this in its own bootstrap; a local stack
--      does not, so without it every service-role query fails with
--      "permission denied for table ...").
--   2. Seed the minimum fixture the inbound webhook needs to resolve
--      tenancy — an account, its profile, and a connected WhatsApp
--      number — so scripts/dev/simulate-inbound.mjs works right after
--      a reset.
-- ============================================================

-- ============================================================
-- 1. API ROLE GRANTS
-- ============================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;

-- Anything created later in this session inherits the same grants.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;

-- The blanket GRANT above also undoes the column and table REVOKEs the
-- migrations wrote, because the seed runs after them. Production never
-- runs this file and keeps them, so restore every one here: otherwise a
-- browser query that fails with "permission denied" in production
-- passes locally. Keep this list in step with the migrations.
REVOKE ALL ON
  public.schema_release, public.ai_summary_content_versions, public.ai_summary_jobs,
  public.ai_summary_daily_state, public.workspace_permission_rules, public.workspace_role_permissions,
  public.call_workspace_settings, public.call_agent_schedule, public.call_transcription_consents,
  public.call_transcripts, public.whatsapp_call_grants, public.web_push_subscriptions
FROM anon, authenticated;

REVOKE ALL ON public.ai_configs, public.ai_conversation_summaries FROM anon, authenticated;
GRANT SELECT (id, account_id, is_active, auto_reply_enabled) ON public.ai_configs TO authenticated;
GRANT SELECT ON public.ai_conversation_summaries TO authenticated;

REVOKE SELECT ON public.ad_accounts FROM anon, authenticated;
GRANT SELECT (
  id, account_id, platform, external_id, name, currency, token_expires_at,
  status, last_error, last_synced_at, created_by, created_at, updated_at, timezone
) ON public.ad_accounts TO authenticated;

REVOKE UPDATE ON public.accounts FROM authenticated;
GRANT UPDATE (name, default_currency) ON public.accounts TO authenticated;

REVOKE UPDATE ON public.notifications FROM authenticated;
GRANT UPDATE (read_at) ON public.notifications TO authenticated;

REVOKE INSERT, UPDATE, DELETE ON public.automations, public.automation_steps FROM anon, authenticated;
REVOKE ALL ON public.ai_reply_dispatches FROM anon, authenticated;

REVOKE UPDATE ON public.contact_tasks FROM authenticated;
GRANT UPDATE (title, notes, due_at, completed_at, notified_at, updated_at) ON public.contact_tasks TO authenticated;

REVOKE SELECT ON public.call_sessions FROM anon, authenticated;
GRANT SELECT (id, account_id, conversation_id, contact_id, status, direction, ring_user_ids,
  answered_by, answered_at, ended_at, created_at, expires_at, duration_seconds, outcome)
  ON public.call_sessions TO authenticated;

-- RLS still applies to anon/authenticated; only service_role bypasses
-- it. These grants restore the table-level privileges RLS builds on,
-- they do not weaken any policy.
--
-- NO FUNCTIONS HERE, AND ESO ES EL ARREGLO (P0-SEC-05)
--
-- Hasta la migración 052 este bloque incluía además:
--
--   GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO anon, ...;
--   ALTER DEFAULT PRIVILEGES ... GRANT ALL ON FUNCTIONS TO anon, ...;
--
-- El argumento de arriba —«RLS sigue aplicando, esto no debilita
-- ninguna política»— es cierto para TABLAS y falso para funciones
-- SECURITY DEFINER, que se saltan RLS por definición: es para lo que
-- existen. Aquel GRANT le entregaba a `anon` todas las funciones que
-- ignoran RLS del esquema, y además borraba cada REVOKE que las
-- migraciones habían escrito, porque el seed corre después.
--
-- El daño no era solo local. Dejaba la base de desarrollo MÁS
-- permisiva que producción, así que ninguna prueba local podía
-- detectar un fallo de permisos de este tipo — que es exactamente lo
-- que pasó: once funciones llevaban tiempo abiertas a `anon` y el
-- entorno donde se probaba no podía enseñarlo.
--
-- Las funciones ya no necesitan nada aquí: cada migración concede
-- explícitamente el rol que la llama (service_role o authenticated) y
-- la 052 revoca el resto. Si al añadir una función nueva algo falla
-- con «permission denied for function», la respuesta es un GRANT
-- nominal en su propia migración, nunca reabrir este atajo.

-- ============================================================
-- 2. DEV FIXTURE
--
-- The auth user is the local development login (dev@local.test). Public
-- sign-up is closed, so it carries a known password, which is only ever
-- in a local database: this file never runs against a hosted project.
-- `pnpm dev:setup` keeps the same password and adds a sample chat.
-- ============================================================
-- The token columns below are nullable in the schema but GoTrue scans
-- them into non-nullable Go strings. Leaving them NULL makes any query
-- that returns this row fail with "Database error finding users" — the
-- Auth tab in Studio and every `admin.listUsers()` call, including the
-- one the E2E seed uses. They are empty strings on every user GoTrue
-- creates itself, so match that.
INSERT INTO auth.users (
  instance_id, id, aud, role, email,
  encrypted_password, email_confirmed_at, created_at, updated_at,
  confirmation_token, recovery_token, email_change, email_change_token_new, phone
)
VALUES (
  '00000000-0000-0000-0000-000000000000',
  '11111111-1111-1111-1111-111111111111',
  'authenticated', 'authenticated', 'dev@local.test',
  extensions.crypt('Prueba-local-1', extensions.gen_salt('bf')), NOW(), NOW(), NOW(),
  '', '', '', '', ''
)
ON CONFLICT (id) DO NOTHING;

-- The account and profile are created by the new-user trigger; just
-- give them recognisable values.
UPDATE accounts SET name = 'Cuenta de prueba', default_currency = 'PEN'
WHERE owner_user_id = '11111111-1111-1111-1111-111111111111';

UPDATE profiles SET full_name = 'Dev Local'
WHERE user_id = '11111111-1111-1111-1111-111111111111';

-- Connected WhatsApp number. `phone_number_id` is what
-- simulate-inbound.mjs passes as --phone-number-id.
--
-- access_token is the string 'DEV_FAKE_TOKEN' encrypted (AES-GCM)
-- under the fixed local dev key below. The webhook decrypts it
-- eagerly, so it has to be real ciphertext — but it is never sent
-- anywhere, since no local test calls Meta.
--
--   ENCRYPTION_KEY=00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff
--
-- Use exactly that key in .env.local for local development. (In
-- production the key is a real secret and this row does not exist.)
INSERT INTO whatsapp_config (
  user_id, account_id, phone_number_id, waba_id, access_token, status, webhook_token
)
SELECT
  '11111111-1111-1111-1111-111111111111',
  a.id,
  '999888777',
  'WABA_TEST',
  '070707070707070707070707:6f9fac071a9bbe264ee118b8d2ff:2a79c2a52a59fdd9e64e0ccb8227e5cd',
  'connected',
  -- Required NOT NULL as of migration 044 (per-account webhook URL
  -- token). Fixed dev value, unique within this single-row seed.
  'devseedwebhooktoken0000000000000'
FROM accounts a
WHERE a.owner_user_id = '11111111-1111-1111-1111-111111111111'
ON CONFLICT (phone_number_id) DO NOTHING;
