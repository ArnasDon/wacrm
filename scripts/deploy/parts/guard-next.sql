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
