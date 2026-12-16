-- Lo que debe cumplirse tras la entrega, por el camino que sea.
DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO bad FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
      AND (has_function_privilege('public', p.oid, 'EXECUTE')
        -- anon ya podia llamar a estas antes de la 059; sin sesion no devuelven nada.
        OR (has_function_privilege('anon', p.oid, 'EXECUTE') AND p.proname <> ALL ('{is_account_member,peek_invitation}'::text[])));
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'SECURITY DEFINER abierta: %', bad; END IF;
  SELECT string_agg(relname, ', ') INTO bad FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND NOT relrowsecurity;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'Tablas sin RLS: %', bad; END IF;
  SELECT string_agg(relname, ', ') INTO bad FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname <> 'schema_release'
      AND NOT (has_table_privilege('service_role', oid, 'SELECT') AND has_table_privilege('service_role', oid, 'INSERT')
           AND has_table_privilege('service_role', oid, 'UPDATE') AND has_table_privilege('service_role', oid, 'DELETE'));
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'El servidor no puede usar: %', bad; END IF;
  SELECT string_agg(relname, ', ') INTO bad FROM pg_class c
    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
      AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polpermissive AND p.polcmd IN ('r','*'))
      AND NOT has_any_column_privilege('authenticated', oid, 'SELECT');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'La sesion no puede leer: %', bad; END IF;
END $$;
