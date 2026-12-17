-- ============================================================
-- 074_server_only_writes
--
-- Los mensajes y la conexión de WhatsApp los escribe solo el servidor, que
-- comprueba el rol, verifica con Meta y fija el autor. La lectura no cambia.
--
-- DESPUÉS de desplegar la versión que escribe desde el servidor y con la
-- instalación anterior apagada: las versiones previas envían el mensaje a Meta
-- y no podrían guardarlo. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '10s';

REVOKE INSERT, UPDATE, DELETE ON public.messages, public.whatsapp_config
  FROM PUBLIC, anon, authenticated;

-- Puente para la instalación anterior (docs/deploy/wacrm-next-3-compat-open.sql).
-- Daba lectura de tabla entera; al retirarlo quedan las columnas que cada
-- migración concedió, sean las que sean. Sin puente, esto no hace nada.
DROP POLICY IF EXISTS whatsapp_config_select_compat ON public.whatsapp_config;

DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT c.oid::regclass AS tabla, c.relname, (
      SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum)
      FROM pg_attribute a, aclexplode(a.attacl) g
      WHERE a.attrelid = c.oid AND NOT a.attisdropped
        AND g.grantee = 'authenticated'::regrole AND g.privilege_type = 'SELECT'
    ) AS columnas
    FROM pg_class c
    WHERE c.oid IN ('public.ai_configs'::regclass, 'public.ad_accounts'::regclass, 'public.call_sessions'::regclass)
      AND has_table_privilege('authenticated', c.oid, 'SELECT')
  LOOP
    EXECUTE format('REVOKE SELECT ON %s FROM PUBLIC, anon, authenticated', item.tabla);
    IF item.relname = 'ai_configs' THEN
      REVOKE INSERT, UPDATE, DELETE ON public.ai_configs FROM PUBLIC, anon, authenticated;
    END IF;
    IF item.columnas IS NOT NULL THEN
      EXECUTE format('GRANT SELECT (%s) ON %s TO authenticated', item.columnas, item.tabla);
    END IF;
  END LOOP;
END;
$$;

INSERT INTO public.schema_release (version, bundle)
VALUES ('074', 'supabase/migrations/074_server_only_writes.sql')
ON CONFLICT (version) DO NOTHING;
