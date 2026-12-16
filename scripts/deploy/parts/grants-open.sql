-- ############################################################
-- ##  PERMISOS POR DEFECTO DE LA API
-- ############################################################
-- De la 001 a la 058, las migraciones dan por hecho que una tabla nueva
-- de public nace accesible para anon, authenticated y service_role, y
-- despues cierran lo que toca. Supabase ha retirado ese permiso por
-- defecto en los proyectos nuevos. Sin el, ni el servidor podria leer las
-- tablas. Se abre mientras corre este script y, al final, se deja como
-- estaba. Desde la 059 cada migracion concede lo suyo.
DO $grants$
DECLARE r text; closed text := '';
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_default_acl d, aclexplode(d.defaclacl) a
      WHERE d.defaclrole = current_user::regrole AND d.defaclnamespace = 'public'::regnamespace
        AND d.defaclobjtype = 'r' AND a.grantee = r::regrole AND a.privilege_type = 'SELECT'
    ) THEN
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', r);
      closed := closed || ',' || r;
    END IF;
  END LOOP;
  PERFORM set_config('wacrm.closed_default_grants', ltrim(closed, ','), false);
END
$grants$;
