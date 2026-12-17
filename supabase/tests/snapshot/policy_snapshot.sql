-- Volcado de permisos efectivos, para comparar antes y después de tocar políticas.
--
-- La matriz dice si se cumplen las reglas; esto anota TODO lo que la base
-- responde, fila a fila, para que un cambio de políticas que no deba cambiar
-- nada se demuestre con un `diff` vacío. Usa las empresas y las herramientas de
-- la matriz, así que se ejecuta detrás de su primera parte:
--
--   cd supabase/tests
--   { sed '/ 1\. ajena$/,$d' isolation_matrix.sql; cat snapshot/policy_snapshot.sql; } \
--     | psql -qAtX -v ON_ERROR_STOP=1 > antes.txt
--   … aplicar la migración …            > despues.txt
--   diff antes.txt despues.txt
--
-- Solo en una base local. Se revierte al terminar.
--
-- QUÉ ANOTA, por persona y por permiso retirado o concedido a su rol:
--   leer      qué filas ve, por etiqueta;
--   editar, borrar   sin filtro (solo la política de escritura) y fila a fila;
--   crear     cada variante, en la empresa propia y en la ajena;
--   storage   las cuatro operaciones por carpeta;
--   realtime  quién recibe cada cambio, con `realtime.apply_rls`, la misma
--             función que usa el servidor de Realtime.

SET LOCAL client_min_messages = warning;

-- -------------------------------------------------------------- más filas

-- Variantes que distinguen las condiciones de las políticas. `{…}` como en las
-- reglas de la matriz.
CREATE TEMP TABLE variantes (tabla text, nombre text, extra text);
INSERT INTO variantes SELECT tabla, 'base', '{}' FROM casos;
INSERT INTO variantes VALUES
  ('ad_campaigns', 'sincronizada', '{"is_manual": false}'),
  ('ad_metrics_daily', 'sincronizada', '{"origin": "api"}'),
  ('account_invitations', 'visor', '{"role": "viewer"}'),
  ('account_invitations', 'admin', '{"role": "admin"}'),
  ('account_invitations', 'aceptada', '{"accepted_at": "2026-01-01"}'),
  ('ai_contact_memory', 'caducada', '{"kind": "product", "expires_at": "2020-01-01"}'),
  ('ai_contact_memory', 'vacia', '{"kind": "interest", "value": null}'),
  ('ai_learning_proposals', 'ajena', '{"proposed_by": null}'),
  ('messages', 'cliente', '{"sender_type": "customer"}'),
  ('messages', 'llamada', '{"content_type": "call", "message_id": "llamada-$n"}'),
  ('message_reactions', 'cliente', '{"actor_type": "customer", "actor_id": "{a.contacts.id}"}'),
  ('contact_tasks', 'asignada', '{"assigned_user_id": "{a.agent}"}'),
  ('contact_tasks', 'sin_autor', '{"created_by": null}'),
  ('call_sessions', 'atendida', '{"answered_by": "{a.agent}"}'),
  ('call_sessions', 'sonando', '{"ring_user_ids": ["{a.agent}", "{a.viewer}"]}'),
  ('call_sessions', 'para_supervisor', '{"answered_by": "{a.supervisor}"}');
INSERT INTO variantes
SELECT 'notifications', t, jsonb_build_object('type', t)::text
FROM unnest(ARRAY['ai_handoff', 'deal_assigned', 'missed_call', 'task_due']) t;

CREATE TEMP TABLE etiquetas (tabla text, clave text, etiqueta text, fila jsonb);
GRANT SELECT ON etiquetas TO authenticated, anon;

CREATE FUNCTION pg_temp.clave_sql(p_tabla text) RETURNS text LANGUAGE sql AS $$
  SELECT 'concat_ws(''/'', ' || string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) || ')'
  FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
  WHERE i.indisprimary AND i.indrelid = format('public.%I', p_tabla)::regclass;
$$;

-- Las filas de muestra y, por cada variante, una a nombre de cada persona de `a`
-- y una de `b`. Lo que una restricción única no deja repetir se queda en una.
DO $$
DECLARE v record; quien record; nueva jsonb; texto text;
BEGIN
  FOR v IN SELECT * FROM filas WHERE empresa IN ('a', 'b') LOOP
    EXECUTE format('INSERT INTO etiquetas SELECT %L, %s, %L, to_jsonb(t) FROM public.%I t WHERE %s',
      v.tabla, pg_temp.clave_sql(v.tabla), v.empresa || ':muestra', v.tabla, pg_temp.donde(v.tabla, v.fila));
  END LOOP;
  FOR v IN SELECT * FROM variantes WHERE tabla NOT IN ('accounts', 'profiles', 'schema_release', 'workspace_permission_rules') ORDER BY tabla, nombre LOOP
    FOR quien IN SELECT * FROM actores WHERE empresa = 'a' OR (empresa = 'b' AND rol = 'agent') ORDER BY empresa, rol LOOP
      texto := replace(v.extra, '$n', quien.empresa || quien.rol);
      IF quien.empresa = 'b' THEN texto := replace(texto, '{a.', '{b.'); END IF;
      BEGIN
        nueva := pg_temp.fila(quien.empresa, v.tabla, quien.uid, pg_temp.sustituir(texto)::jsonb);
        EXECUTE pg_temp.crear(v.tabla, nueva) || format(' RETURNING to_jsonb(%I)', v.tabla) INTO nueva;
        EXECUTE format('INSERT INTO etiquetas SELECT %L, %s, %L, to_jsonb(t) FROM public.%I t WHERE %s',
          v.tabla, pg_temp.clave_sql(v.tabla), format('%s:%s/%s', quien.empresa, v.nombre, quien.rol), v.tabla, pg_temp.donde(v.tabla, nueva));
      EXCEPTION WHEN unique_violation THEN NULL;
      END;
    END LOOP;
  END LOOP;
END;
$$;
-- Los demás perfiles y empresas, para que también tengan nombre.
INSERT INTO etiquetas
SELECT 'profiles', p.id::text, x.empresa || ':' || x.rol, to_jsonb(p) FROM public.profiles p JOIN actores x ON x.uid = p.user_id
WHERE NOT EXISTS (SELECT 1 FROM etiquetas e WHERE e.tabla = 'profiles' AND e.clave = p.id::text);

SELECT 'filas', tabla, string_agg(etiqueta, ' ' ORDER BY etiqueta) FROM etiquetas GROUP BY tabla ORDER BY tabla;

-- ------------------------------------------------------------ privilegios

SELECT 'privilegios', c.relname, r, string_agg(p, ',' ORDER BY p)
FROM pg_class c, unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
  AND (has_table_privilege(r, c.oid, p) OR (p <> 'DELETE' AND has_any_column_privilege(r, c.oid, p)))
GROUP BY 1, 2, 3 ORDER BY 2, 3;

-- ---------------------------------------------------------------- volcado

CREATE FUNCTION pg_temp.limpio(p_texto text) RETURNS text LANGUAGE sql AS $$
  SELECT regexp_replace(p_texto, '[0-9a-f]{8}-[0-9a-f-]{27}|iso\d+', '*', 'g');
$$;

-- Igual que `intento`, pero devuelve lo que ve: las etiquetas, en orden.
CREATE FUNCTION pg_temp.ve(p_uid uuid, p_tabla text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE salida text; papel text := CASE WHEN p_uid IS NULL THEN 'anon' ELSE 'authenticated' END;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '', true),
    set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', papel)::text, true),
    set_config('role', papel, true);
  EXECUTE format('SELECT string_agg(coalesce(e.etiqueta, ''?''), '' '' ORDER BY e.etiqueta)
    FROM (SELECT %s AS clave FROM public.%I) t LEFT JOIN etiquetas e ON e.tabla = %L AND e.clave = t.clave',
    pg_temp.clave_sql(p_tabla), p_tabla, p_tabla) INTO salida;
  PERFORM set_config('role', 'none', true);
  RETURN coalesce(salida, '-');
EXCEPTION WHEN OTHERS THEN RETURN 'e=' || SQLSTATE;
END;
$$;

CREATE TEMP TABLE volcado (configuracion text, quien text, tabla text, operacion text, resultado text);

CREATE FUNCTION pg_temp.volcar(p_configuracion text, p_empresa text, p_rol text, p_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  t record; e record; v record; col text; ctids text; texto text; autor uuid; destino text;
  papel text := CASE WHEN p_uid IS NULL THEN 'anon' ELSE 'authenticated' END;
  yo text := p_empresa || '.' || p_rol;
BEGIN
  FOR t IN SELECT c.tabla, format('public.%I', c.tabla)::regclass AS oid FROM casos c ORDER BY 1 LOOP
    IF has_any_column_privilege(papel, t.oid, 'SELECT') THEN
      INSERT INTO volcado VALUES (p_configuracion, yo, t.tabla, 'leer', pg_temp.ve(p_uid, t.tabla));
    END IF;
    IF has_any_column_privilege(papel, t.oid, 'UPDATE') OR has_table_privilege(papel, t.oid, 'DELETE') THEN
      col := pg_temp.columna_editable(t.tabla);
      EXECUTE format('SELECT array_agg(ctid) FROM public.%I', t.tabla) INTO ctids;
      INSERT INTO volcado
      SELECT p_configuracion, yo, t.tabla, op || ' todo', pg_temp.limpio(pg_temp.intento(p_uid, s, format(
        'SELECT count(*) FROM unnest(%L::tid[]) v(c) WHERE NOT EXISTS (SELECT 1 FROM public.%I t WHERE t.ctid = v.c)', ctids, t.tabla)))
      FROM (VALUES ('editar', format('UPDATE public.%I SET %I = %I', t.tabla, col, col)),
                   ('borrar', format('DELETE FROM public.%I', t.tabla))) o(op, s);
      FOR e IN SELECT * FROM etiquetas x WHERE x.tabla = t.tabla LOOP
        INSERT INTO volcado
        SELECT p_configuracion, yo, t.tabla, op || ' ' || e.etiqueta, pg_temp.limpio(pg_temp.intento(p_uid, s))
        FROM (VALUES ('editar', format('UPDATE public.%I SET %I = %s WHERE %s', t.tabla, col, pg_temp.valor(t.tabla, col, e.fila), pg_temp.donde(t.tabla, e.fila))),
                     ('borrar', format('DELETE FROM public.%I WHERE %s', t.tabla, pg_temp.donde(t.tabla, e.fila)))) o(op, s);
      END LOOP;
    END IF;
    IF has_any_column_privilege(papel, t.oid, 'INSERT') THEN
      FOR v IN SELECT * FROM variantes x WHERE x.tabla = t.tabla LOOP
        FOREACH destino IN ARRAY ARRAY['a', 'b'] LOOP
          autor := coalesce(p_uid, (SELECT uid FROM actores WHERE empresa = destino AND rol = 'owner'));
          texto := replace(v.extra, '$n', 'nuevo');
          IF destino = 'b' THEN texto := replace(texto, '{a.', '{b.'); END IF;
          INSERT INTO volcado VALUES (p_configuracion, yo, t.tabla, format('crear %s en %s', v.nombre, destino),
            pg_temp.limpio(pg_temp.intento(p_uid, pg_temp.crear(t.tabla, pg_temp.fila(destino, t.tabla, autor, pg_temp.sustituir(texto)::jsonb)))));
        END LOOP;
      END LOOP;
    END IF;
  END LOOP;

  -- Storage: carpeta de la empresa, carpeta propia y carpeta de `b`.
  INSERT INTO volcado
  SELECT p_configuracion, yo, 'storage/' || b.id, op || ' ' || c.nombre, pg_temp.limpio(pg_temp.intento(p_uid, CASE op
      WHEN 'leer' THEN format('SELECT count(*) FROM storage.objects WHERE bucket_id = %L AND name = %L', b.id, c.carpeta || '/volcado.bin')
      WHEN 'crear' THEN format('INSERT INTO storage.objects (bucket_id, name) VALUES (%L, %L) RETURNING *', b.id, c.carpeta || '/nuevo.bin')
      WHEN 'reemplazar' THEN format('INSERT INTO storage.objects (bucket_id, name) VALUES (%L, %L)
        ON CONFLICT (bucket_id, name) DO UPDATE SET metadata = ''{}'' RETURNING *', b.id, c.carpeta || '/volcado.bin')
      ELSE format('DELETE FROM storage.objects WHERE bucket_id = %L AND name = %L', b.id, c.carpeta || '/volcado.bin') END))
  FROM storage.buckets b, carpetas c, unnest(ARRAY['leer', 'crear', 'reemplazar', 'borrar']) op;
END;
$$;

CREATE TEMP TABLE carpetas AS
SELECT 'empresa a' AS nombre, pg_temp.sustituir('account-{a.accounts.id}') AS carpeta
UNION ALL SELECT 'empresa b', pg_temp.sustituir('account-{b.accounts.id}')
UNION ALL SELECT 'persona ' || rol, uid::text FROM actores WHERE empresa = 'a';
INSERT INTO storage.objects (bucket_id, name) SELECT b.id, c.carpeta || '/volcado.bin' FROM storage.buckets b, carpetas c;

-- Realtime: todos suscritos a todo lo publicado.
CREATE TEMP TABLE suscritos AS
SELECT uid, empresa || '.' || rol AS quien, 'authenticated' AS papel FROM actores
UNION ALL SELECT gen_random_uuid(), 'sin_sesion', 'anon';
INSERT INTO realtime.subscription (subscription_id, entity, claims)
SELECT s.uid, format('public.%I', p.tablename)::regclass,
  jsonb_strip_nulls(jsonb_build_object('sub', CASE WHEN s.papel = 'authenticated' THEN s.uid END, 'role', s.papel))
FROM suscritos s, pg_publication_tables p WHERE p.pubname = 'supabase_realtime' AND p.schemaname = 'public';

CREATE FUNCTION pg_temp.volcar_realtime(p_configuracion text, p_acciones text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE e record; accion text; columnas jsonb; claves jsonb; reciben text;
BEGIN
  FOR e IN SELECT x.*, format('public.%I', x.tabla)::regclass AS oid FROM etiquetas x
    JOIN pg_publication_tables p ON p.pubname = 'supabase_realtime' AND p.schemaname = 'public' AND p.tablename = x.tabla
    ORDER BY x.tabla, x.etiqueta
  LOOP
    SELECT jsonb_agg(jsonb_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'typeoid', a.atttypid,
             -- wal2json escribe los arrays como los imprime Postgres, no como JSON.
             'value', CASE WHEN jsonb_typeof(e.fila -> a.attname) = 'array' AND t.typcategory = 'A'
               THEN to_jsonb('{' || (SELECT coalesce(string_agg(to_json(i)::text, ','), '') FROM jsonb_array_elements_text(e.fila -> a.attname) i) || '}')
               ELSE e.fila -> a.attname END) ORDER BY a.attnum),
           jsonb_agg(jsonb_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'typeoid', a.atttypid)) FILTER (WHERE a.attnum = ANY (i.indkey))
      INTO columnas, claves
    FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid JOIN pg_index i ON i.indrelid = a.attrelid AND i.indisprimary
    WHERE a.attrelid = e.oid AND a.attnum > 0 AND NOT a.attisdropped;
    FOREACH accion IN ARRAY p_acciones LOOP
      SELECT string_agg(q.quien, ' ' ORDER BY q.quien) || coalesce(' ' || max(q.errores), '') INTO reciben FROM (
        SELECT s.quien, nullif(array_to_string(r.errors, ','), '') AS errores
        FROM realtime.apply_rls(jsonb_build_object('action', accion, 'schema', 'public', 'table', e.tabla, 'timestamp', now(),
          'columns', columnas, 'pk', claves, 'identity', CASE WHEN accion = 'U' THEN columnas ELSE '[]' END)) r
        CROSS JOIN unnest(r.subscription_ids) u(id) JOIN suscritos s ON s.uid = u.id) q;
      INSERT INTO volcado VALUES (p_configuracion, 'realtime', e.tabla, accion || ' ' || e.etiqueta, coalesce(reciben, '-'));
    END LOOP;
  END LOOP;
END;
$$;

-- Sin cambios de permisos: todo el mundo.
DO $$
DECLARE quien record;
BEGIN
  FOR quien IN SELECT empresa, rol, uid FROM actores WHERE empresa <> 'b' UNION ALL SELECT '-', 'sin_sesion', NULL LOOP
    PERFORM pg_temp.volcar('de fábrica', quien.empresa, quien.rol, quien.uid);
  END LOOP;
  PERFORM pg_temp.volcar_realtime('de fábrica', ARRAY['I', 'U']);
END;
$$;

-- Cada permiso, retirado y concedido a cada rol de `a`; y todos retirados. Al
-- propietario no se le pueden cambiar.
DO $$
DECLARE quien record; caso record; empresa_a uuid := pg_temp.sustituir('{a.accounts.id}')::uuid;
BEGIN
  FOR caso IN
    SELECT permission AS nombre, ARRAY[permission] AS permisos, valor FROM public.workspace_permission_rules, unnest(ARRAY[false, true]) valor
    UNION ALL SELECT 'todos', array_agg(permission), false FROM public.workspace_permission_rules
    ORDER BY 1, 3
  LOOP
    DELETE FROM public.workspace_role_permissions WHERE account_id = empresa_a;
    INSERT INTO public.workspace_role_permissions (account_id, role, permission, allowed)
    SELECT empresa_a, r, p, caso.valor FROM unnest(enum_range(NULL::public.account_role_enum)) r, unnest(caso.permisos) p
    WHERE r <> 'owner';
    FOR quien IN SELECT * FROM actores WHERE empresa = 'a' AND rol <> 'owner' LOOP
      PERFORM pg_temp.volcar(format('%s %s', CASE WHEN caso.valor THEN 'con' ELSE 'sin' END, caso.nombre), quien.empresa, quien.rol, quien.uid);
    END LOOP;
    PERFORM pg_temp.volcar_realtime(format('%s %s', CASE WHEN caso.valor THEN 'con' ELSE 'sin' END, caso.nombre), ARRAY['I']);
  END LOOP;
END;
$$;

SELECT * FROM volcado ORDER BY configuracion, quien, tabla, operacion, resultado;
SELECT 'total', count(*) FROM volcado;

ROLLBACK;
