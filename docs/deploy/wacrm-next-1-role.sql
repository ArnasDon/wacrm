-- ============================================================
-- CRM — WACRM Next, paso 1 de 2: rol supervisor
-- Migration 060.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/wacrm-next-1-role.sql 060
--
-- Pegar y ejecutar SOLO, antes de wacrm-next-2-main.sql. Postgres no
-- deja usar un valor de enum en la misma transaccion que lo crea, y el
-- editor de Supabase envia cada ejecucion como una sola transaccion.
--
-- Inocuo para la version de la aplicacion que ya esta en marcha, y
-- reejecutable: no hay que coordinarlo con ningun deploy.
-- ============================================================


-- ############################################################
-- ##  060_supervisor_role.sql
-- ############################################################

-- Install the role in its own migration so PostgreSQL commits the enum
-- value before the permission configuration references it.
ALTER TYPE public.account_role_enum ADD VALUE IF NOT EXISTS 'supervisor' AFTER 'admin';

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
  ('060', 'docs/deploy/wacrm-next-1-role.sql')
ON CONFLICT (version) DO NOTHING;
