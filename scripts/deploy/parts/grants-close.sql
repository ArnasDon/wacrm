-- ############################################################
-- ##  PERMISOS POR DEFECTO: DEJARLOS COMO ESTABAN
-- ############################################################
DO $grants$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY string_to_array(current_setting('wacrm.closed_default_grants', true), ',') LOOP
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM %I', r);
  END LOOP;
END
$grants$;
