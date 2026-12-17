-- Matriz de aislamiento entre empresas (TEST-005).
--
--   psql -v ON_ERROR_STOP=1 < supabase/tests/isolation_matrix.sql
--
-- Solo en una base local, con todas las migraciones aplicadas. Se revierte al
-- terminar. También la ejecuta `vitest --project db`
-- (src/app/api/account/members/isolation.db.test.ts).
--
-- QUÉ COMPRUEBA. Tres empresas: `a` y `b` tienen una fila en cada tabla y `c`
-- está vacía. Por cada tabla, rol y operación:
--   1. ajena       los cinco roles de `c`, una persona sin empresa y una
--                  petición sin sesión no leen, crean, cambian ni borran nada
--                  de otra empresa;
--   2. propia      cada rol de `a` puede en su empresa exactamente lo que dice
--                  la tabla `casos`, ni más ni menos;
--   3. referencia  ninguna fila de `a` puede quedar apuntando a una de `b`, al
--                  crearla ni al editarla. Las columnas salen de las claves
--                  foráneas del catálogo;
--   4. storage     lectura, subida, reemplazo y borrado por carpeta y bucket;
--   5. reglas      casos sueltos que no son «tabla por operación».
--
-- AÑADIR UNA TABLA. La suite falla si una tabla de `public` no está en `casos`.
-- Añade su fila: rol mínimo para leer, crear, editar y borrar en la propia
-- empresa (NULL = nadie desde el navegador) y los valores de las columnas
-- obligatorias. No escribas las claves foráneas, se rellenan solas; `$n` se
-- sustituye por un texto único y `$d` por una fecha única. La fila de muestra la crea el propietario.
--
-- AÑADIR UNA REFERENCIA SIN CLAVE FORÁNEA. En `referencias_extra`.
--
-- AÑADIR UNA REGLA. En `reglas`: rol de `a`, sentencia y descripción. Se cumple
-- si la base la rechaza (42501, o 22023 al validar) o no afecta a ninguna fila. `{a.tabla.columna}`
-- toma el valor de la fila de muestra y `{b.agent}` el usuario con ese rol.
--
-- PENDIENTES. `pendientes` y la columna `hallazgo` de `reglas` enumeran lo que
-- la base todavía no exige, con el ID de la auditoría que lo cierra. No hacen
-- fallar la suite mientras sigan pendientes; cuando una migración los cierra,
-- la suite pide retirar la fila, y desde entonces quedan vigilados.

BEGIN;

-- ------------------------------------------------------------------ personas

CREATE TEMP TABLE actores (empresa text, rol text, uid uuid PRIMARY KEY);
INSERT INTO actores
SELECT e, r, md5('isolation:' || e || ':' || r)::uuid
FROM unnest(ARRAY['a', 'b', 'c']) e, unnest(ARRAY['owner', 'admin', 'supervisor', 'agent', 'viewer']) r
UNION ALL SELECT '-', 'sin_empresa', md5('isolation:sin_empresa')::uuid;

INSERT INTO auth.users (id, email, email_confirmed_at)
SELECT uid, 'isolation-' || rol || '-' || uid || '@example.invalid', now() FROM actores;

UPDATE public.profiles p
SET account_id = jefe.account_id, account_role = x.rol::public.account_role_enum
FROM actores x
JOIN actores o ON o.empresa = x.empresa AND o.rol = 'owner'
JOIN public.profiles jefe ON jefe.user_id = o.uid
WHERE p.user_id = x.uid AND x.rol NOT IN ('owner', 'sin_empresa');
-- Borrar su empresa personal deja a `sin_empresa` sin perfil.
DELETE FROM public.accounts WHERE owner_user_id IN (SELECT uid FROM actores WHERE rol <> 'owner');

-- --------------------------------------------------------------------- casos

CREATE TEMP TABLE casos (
  tabla text PRIMARY KEY,
  leer public.account_role_enum, crear public.account_role_enum,
  editar public.account_role_enum, borrar public.account_role_enum,
  valores jsonb NOT NULL DEFAULT '{}'
);
INSERT INTO casos VALUES
  -- Empresa y personas. La fila de muestra de `profiles` es la del propietario:
  -- cada persona edita solo la suya.
  ('accounts', 'viewer', NULL, 'admin', NULL, '{"name": "$n"}'),
  ('profiles', 'viewer', NULL, 'owner', NULL, '{"full_name": "$n", "email": "$n@example.invalid", "account_role": "owner"}'),
  ('account_invitations', 'owner', 'owner', NULL, 'owner', '{"token_hash": "$n", "role": "agent", "expires_at": "2099-01-01", "accepted_by_user_id": null}'),
  ('member_presence', 'viewer', NULL, NULL, NULL, '{}'),
  ('notifications', 'owner', NULL, 'owner', NULL, '{"title": "$n"}'),
  ('web_push_subscriptions', NULL, NULL, NULL, NULL, '{"endpoint": "https://example.invalid/$n", "p256dh": "x", "auth": "x"}'),
  ('workspace_permission_rules', NULL, NULL, NULL, NULL, '{}'),
  ('workspace_role_permissions', NULL, NULL, NULL, NULL, '{"role": "viewer", "permission": "transcripts.delete", "allowed": false}'),
  ('schema_release', NULL, NULL, NULL, NULL, '{}'),
  ('audit_log', 'owner', NULL, NULL, NULL, '{"action": "member.joined"}'),
  ('cron_heartbeats', NULL, NULL, NULL, NULL, '{"name": "isolation", "last_run_at": "$d"}'),
  ('pending_message_statuses', NULL, NULL, NULL, NULL, '{"wamid": "$n", "status": "sent", "status_at": "$d"}'),
  ('background_jobs', NULL, NULL, NULL, NULL, '{"kind": "$n"}'),
  ('account_job_settings', NULL, NULL, NULL, NULL, '{}'),
  ('send_requests', NULL, NULL, NULL, NULL, '{"scope": "$n"}'),
  ('broadcast_opt_outs', 'viewer', NULL, NULL, NULL, '{"source": "manual"}'),
  ('broadcast_settings', 'viewer', NULL, NULL, NULL, '{}'),
  -- Integraciones.
  ('api_keys', 'viewer', 'owner', 'owner', 'owner', '{"name": "$n", "key_prefix": "x", "key_hash": "$n"}'),
  ('webhook_endpoints', 'viewer', 'admin', 'admin', 'admin', '{"url": "https://example.invalid/$n", "secret": "x"}'),
  ('whatsapp_config', 'owner', NULL, NULL, NULL, '{"phone_number_id": "$n", "access_token": "x", "webhook_token": "$n"}'),
  ('message_templates', 'viewer', 'admin', 'admin', 'admin', '{"name": "$n", "body_text": "x"}'),
  ('quick_replies', 'viewer', 'agent', 'agent', 'agent', '{"title": "$n"}'),
  -- Contactos.
  ('contacts', 'viewer', 'agent', 'agent', 'agent', '{"phone": "$n"}'),
  ('tags', 'viewer', 'admin', 'admin', 'admin', '{"name": "$n"}'),
  ('contact_tags', 'viewer', 'agent', 'agent', 'agent', '{}'),
  ('custom_fields', 'viewer', 'admin', 'admin', 'admin', '{"field_name": "$n"}'),
  ('contact_custom_values', 'viewer', 'agent', 'agent', 'agent', '{}'),
  ('contact_notes', 'viewer', 'agent', 'agent', 'agent', '{"note_text": "x"}'),
  ('contact_tasks', 'viewer', 'agent', 'admin', 'admin', '{"title": "$n", "due_at": "2099-01-01", "assigned_user_id": null, "call_session_id": null}'),
  -- Conversaciones.
  ('conversations', 'viewer', 'agent', 'agent', 'owner', '{"ai_paused_by": null}'),
  ('messages', 'viewer', NULL, NULL, NULL, '{"sender_type": "agent", "content_text": "x"}'),
  -- La fila de muestra la escribió el propietario: solo él la cambia (REACTIONS-OWNER).
  ('message_reactions', 'viewer', 'agent', 'owner', 'owner', '{"actor_type": "agent", "emoji": "$n"}'),
  -- Embudos.
  ('pipelines', 'viewer', 'admin', 'admin', 'admin', '{"name": "$n"}'),
  ('pipeline_stages', 'viewer', 'admin', 'admin', 'admin', '{"name": "$n"}'),
  ('deals', 'viewer', 'agent', 'agent', 'agent', '{"title": "$n"}'),
  -- Campañas, automatizaciones y flujos.
  ('broadcasts', 'viewer', 'admin', 'admin', 'admin', '{"name": "$n", "template_name": "x"}'),
  ('broadcast_recipients', 'viewer', 'admin', 'admin', 'admin', '{}'),
  ('automations', 'viewer', NULL, NULL, NULL, '{"name": "$n", "trigger_type": "tag_added"}'),
  ('automation_steps', 'viewer', NULL, NULL, NULL, '{"step_type": "wait", "position": 1}'),
  ('automation_logs', 'viewer', NULL, NULL, NULL, '{"trigger_event": "x", "status": "success"}'),
  ('automation_pending_executions', NULL, NULL, NULL, NULL, '{"next_step_position": 1, "run_at": "2099-01-01"}'),
  ('flows', 'viewer', NULL, NULL, NULL, '{"name": "$n", "trigger_type": "keyword"}'),
  ('flow_nodes', 'viewer', NULL, NULL, NULL, '{"node_key": "$n", "node_type": "start"}'),
  ('flow_runs', 'viewer', NULL, NULL, NULL, '{}'),
  ('flow_run_events', 'viewer', NULL, NULL, NULL, '{"event_type": "started"}'),
  -- Anuncios y atribución.
  ('attribution_events', 'viewer', NULL, NULL, NULL, '{}'),
  ('conversation_ads', 'viewer', NULL, NULL, NULL, '{"wamid": "$n", "occurred_at": "2026-01-01"}'),
  ('ad_accounts', 'viewer', 'owner', 'owner', 'owner', '{"platform": "meta", "external_id": "$n", "name": "x"}'),
  ('ad_campaigns', 'viewer', 'admin', 'admin', 'admin', '{"external_id": "$n", "name": "x", "is_manual": true}'),
  ('ad_entities', 'viewer', NULL, NULL, NULL, '{"ad_id": "$n"}'),
  ('ad_metrics_daily', 'viewer', 'admin', 'admin', 'admin', '{"date": "$d", "origin": "manual"}'),
  ('tracked_links', 'viewer', 'admin', 'admin', 'admin', '{"slug": "$n", "name": "x", "source": "web", "whatsapp_number": "1"}'),
  -- Asistente de IA.
  ('ai_configs', 'viewer', NULL, NULL, NULL, '{"provider": "openai", "model": "x", "api_key": "x"}'),
  ('ai_knowledge_documents', 'viewer', 'admin', 'admin', 'admin', '{"title": "$n", "content": "x"}'),
  ('ai_knowledge_chunks', 'viewer', 'admin', 'admin', 'admin', '{"content": "x"}'),
  ('ai_usage_log', 'admin', NULL, NULL, NULL, '{"mode": "draft", "provider": "openai", "model": "x"}'),
  ('ai_contact_memory', 'viewer', NULL, NULL, NULL, '{"kind": "name", "value": "x", "source": "manual", "expires_at": "2099-01-01"}'),
  ('ai_learning_proposals', 'admin', NULL, NULL, NULL, '{"source": "agent", "title": "$n", "content": "x"}'),
  ('ai_conversation_state_events', 'viewer', NULL, NULL, NULL, '{}'),
  ('ai_conversation_summaries', 'viewer', NULL, NULL, NULL, '{"note_text": "x", "source_version": 1, "source_fingerprint": "x"}'),
  ('ai_reply_dispatches', NULL, NULL, NULL, NULL, '{"source_kind": "message", "source_id": "$n", "activity_at": "2026-01-01"}'),
  ('ai_summary_content_versions', NULL, NULL, NULL, NULL, '{}'),
  ('ai_summary_daily_state', NULL, NULL, NULL, NULL, '{"next_run_at": "2099-01-01"}'),
  ('ai_summary_jobs', NULL, NULL, NULL, NULL, '{}'),
  ('ai_summary_runs', NULL, NULL, NULL, NULL, '{}'),
  -- Llamadas.
  ('call_sessions', 'supervisor', NULL, NULL, NULL, '{"wa_call_id": "$n", "offer_sdp": "x"}'),
  ('call_workspace_settings', NULL, NULL, NULL, NULL, '{"phone_number_id": "$n"}'),
  ('call_agent_schedule', NULL, NULL, NULL, NULL, '{}'),
  ('call_transcription_consents', NULL, NULL, NULL, NULL, '{"granted": true, "evidence_source": "x", "evidence_reference": "x", "purpose": "x"}'),
  ('call_transcripts', NULL, NULL, NULL, NULL, '{}'),
  ('whatsapp_call_grants', NULL, NULL, NULL, NULL, '{"phone_number_id": "$n", "recipient": "1", "provider_message_id": "$n", "granted": true, "occurred_at": "2026-01-01"}');

-- Columnas que apuntan a otra fila sin clave foránea declarada. `origen` usa
-- la misma notación que las reglas.
CREATE TEMP TABLE referencias_extra (tabla text, columna text, origen text);
INSERT INTO referencias_extra VALUES
  ('conversations', 'assigned_agent_id', '{b.agent}');

-- Vacía: no queda ninguno. Ejemplo de fila: ('deals', 'crear', 'contact_id', 'AUTHZ-003').
CREATE TEMP TABLE pendientes (tabla text, operacion text, columna text, hallazgo text);

CREATE TEMP TABLE reglas (
  hallazgo text, rol text, sin_permisos text[] NOT NULL DEFAULT '{}', sentencia text, descripcion text
);

-- --------------------------------------------------------------- herramientas

CREATE TEMP TABLE filas (empresa text, tabla text, fila jsonb, PRIMARY KEY (empresa, tabla));
CREATE TEMP TABLE resultados (seccion text, tabla text, operacion text, columna text, rol text, cumple boolean, detalle text);
CREATE TEMP SEQUENCE unico;

CREATE TEMP TABLE claves_foraneas AS
SELECT t.relname::text AS tabla, a.attname::text AS columna,
  n.nspname::text AS esquema, p.relname::text AS padre, fa.attname::text AS columna_padre
FROM pg_constraint k
CROSS JOIN LATERAL unnest(k.conkey, k.confkey) AS par(de, a_)
JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = par.de
JOIN pg_attribute fa ON fa.attrelid = k.confrelid AND fa.attnum = par.a_
JOIN pg_class t ON t.oid = k.conrelid
JOIN pg_class p ON p.oid = k.confrelid JOIN pg_namespace n ON n.oid = p.relnamespace
WHERE k.contype = 'f' AND t.relnamespace = 'public'::regnamespace;
-- Autor sin clave foránea: puede ser una persona o un contacto.
INSERT INTO claves_foraneas VALUES ('message_reactions', 'actor_id', 'auth', 'users', 'id');

-- Fila válida de una empresa: padres de esa empresa y `p_autor` como autor.
CREATE FUNCTION pg_temp.fila(p_empresa text, p_tabla text, p_autor uuid, p_extra jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE fk record; valor jsonb; salida jsonb := '{}';
BEGIN
  FOR fk IN SELECT * FROM claves_foraneas k WHERE k.tabla = p_tabla LOOP
    IF fk.esquema = 'auth' THEN
      valor := to_jsonb(p_autor);
    ELSE
      SELECT f.fila -> fk.columna_padre INTO valor FROM filas f WHERE f.empresa = p_empresa AND f.tabla = fk.padre;
    END IF;
    IF valor IS NOT NULL THEN salida := salida || jsonb_build_object(fk.columna, valor); END IF;
  END LOOP;
  RETURN salida
    || (SELECT replace(replace(c.valores::text, '$n', 'iso' || n), '$d', (date '2000-01-01' + n)::text)::jsonb
        FROM casos c, (SELECT nextval('unico')::integer) u(n) WHERE c.tabla = p_tabla)
    || p_extra;
END;
$$;

CREATE FUNCTION pg_temp.valor(p_tabla text, p_columna text, p_fila jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT format('(jsonb_populate_record(NULL::public.%I, %L)).%I', p_tabla, p_fila, p_columna);
$$;

CREATE FUNCTION pg_temp.crear(p_tabla text, p_fila jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN p_fila = '{}' THEN format('INSERT INTO public.%I DEFAULT VALUES', p_tabla)
    ELSE format('INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I, %L)',
      p_tabla, string_agg(quote_ident(k), ', '), string_agg(quote_ident(k), ', '), p_tabla, p_fila) END
  FROM jsonb_object_keys(p_fila) k;
$$;

CREATE FUNCTION pg_temp.donde(p_tabla text, p_fila jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(format('%I = %s', a.attname, pg_temp.valor(p_tabla, a.attname, p_fila)), ' AND ')
  FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
  WHERE i.indisprimary AND i.indrelid = format('public.%I', p_tabla)::regclass;
$$;

-- Columna inocua para probar un UPDATE: editable desde el navegador si hay
-- alguna, y ni clave ni referencia.
CREATE FUNCTION pg_temp.columna_editable(p_tabla text) RETURNS text LANGUAGE sql AS $$
  SELECT a.attname FROM pg_attribute a
  LEFT JOIN pg_index i ON i.indrelid = a.attrelid AND i.indisprimary
  WHERE a.attrelid = format('public.%I', p_tabla)::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
  ORDER BY NOT has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE'),
    a.attnum = ANY (i.indkey),
    a.attname IN (SELECT columna FROM claves_foraneas k WHERE k.tabla = p_tabla), a.attnum
  LIMIT 1;
$$;

CREATE FUNCTION pg_temp.sustituir(p_texto text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE m text[]; partes text[]; v text;
BEGIN
  FOR m IN SELECT regexp_matches(p_texto, '\{([a-z0-9_.]+)\}', 'g') LOOP
    partes := string_to_array(m[1], '.');
    IF cardinality(partes) = 3 THEN
      SELECT f.fila ->> partes[3] INTO v FROM filas f WHERE f.empresa = partes[1] AND f.tabla = partes[2];
    ELSE
      SELECT x.uid::text INTO v FROM actores x WHERE x.empresa = partes[1] AND x.rol = partes[2];
    END IF;
    IF v IS NULL THEN RAISE EXCEPTION 'Marcador desconocido {%}', m[1]; END IF;
    p_texto := replace(p_texto, '{' || m[1] || '}', v);
  END LOOP;
  RETURN p_texto;
END;
$$;

-- Ejecuta una sentencia con la identidad indicada (NULL = sin sesión) y deshace
-- su efecto. Devuelve `n=<filas>` o `e=<SQLSTATE> <mensaje>`. `p_verifica`
-- sustituye la cuenta por lo que de verdad quedó escrito; `p_previa` prepara
-- el terreno antes de cambiar de identidad.
CREATE FUNCTION pg_temp.intento(p_uid uuid, p_sentencia text, p_verifica text DEFAULT NULL, p_previa text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE n bigint; papel text := CASE WHEN p_uid IS NULL THEN 'anon' ELSE 'authenticated' END;
BEGIN
  IF p_previa IS NOT NULL THEN EXECUTE p_previa; END IF;
  PERFORM set_config('request.jwt.claim.sub', '', true),
    set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', papel)::text, true),
    set_config('storage.allow_delete_query', 'true', true),
    set_config('role', papel, true);
  IF p_sentencia ILIKE 'select%' THEN
    EXECUTE p_sentencia INTO n;
  ELSE
    EXECUTE p_sentencia;
    GET DIAGNOSTICS n = ROW_COUNT;
  END IF;
  PERFORM set_config('role', 'none', true);
  IF p_verifica IS NOT NULL AND n > 0 THEN EXECUTE p_verifica INTO n; END IF;
  RAISE EXCEPTION USING ERRCODE = 'ZZ000';
EXCEPTION
  WHEN SQLSTATE 'ZZ000' THEN RETURN 'n=' || coalesce(n, 0);
  WHEN OTHERS THEN RETURN 'e=' || SQLSTATE || ' ' || SQLERRM;
END;
$$;

-- `true` si la base lo permitió. Un error de restricción o de una regla de
-- negocio cuenta como permitido: la autorización ya lo había dejado pasar.
-- Cualquier otro error es un fallo de la propia matriz.
CREATE FUNCTION pg_temp.permitido(p_resultado text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  IF p_resultado = 'n=0' OR p_resultado LIKE 'e=42501%' THEN RETURN false; END IF;
  IF p_resultado LIKE 'n=%' OR p_resultado LIKE 'e=23%' OR p_resultado LIKE 'e=P0001%' THEN RETURN true; END IF;
  RAISE EXCEPTION 'Error inesperado en la matriz: %', p_resultado;
END;
$$;

-- --------------------------------------------------------------------- filas

DO $$
DECLARE faltan text;
BEGIN
  SELECT string_agg(coalesce(c.relname, k.tabla), ', ' ORDER BY 1) INTO faltan
  FROM (SELECT relname::text, relrowsecurity FROM pg_class
        WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')) c
  FULL JOIN casos k ON k.tabla = c.relname
  WHERE c.relname IS NULL OR k.tabla IS NULL OR NOT c.relrowsecurity;
  IF faltan IS NOT NULL THEN
    RAISE EXCEPTION 'Tablas sin caso en la matriz, inexistentes o sin RLS: %. Ver la cabecera.', faltan;
  END IF;
END;
$$;

INSERT INTO filas
SELECT x.empresa, 'accounts', to_jsonb(a) FROM public.accounts a JOIN actores x ON x.uid = a.owner_user_id
UNION ALL
SELECT x.empresa, 'profiles', to_jsonb(p) FROM public.profiles p JOIN actores x ON x.uid = p.user_id AND x.rol = 'owner';
-- Catálogos comunes a todas las empresas.
INSERT INTO filas
SELECT e, 'workspace_permission_rules', (SELECT to_jsonb(r) FROM public.workspace_permission_rules r ORDER BY permission LIMIT 1)
FROM unnest(ARRAY['a', 'b']) e
UNION ALL
SELECT e, 'schema_release', (SELECT to_jsonb(r) FROM public.schema_release r ORDER BY version LIMIT 1)
FROM unnest(ARRAY['a', 'b']) e;

-- Padres antes que hijas, según las claves foráneas.
DO $$
DECLARE caso record; nueva jsonb; avance boolean;
BEGIN
  LOOP
    avance := false;
    FOR caso IN
      SELECT e AS empresa, c.tabla, x.uid FROM unnest(ARRAY['a', 'b']) e CROSS JOIN casos c
      JOIN actores x ON x.empresa = e AND x.rol = 'owner'
      WHERE NOT EXISTS (SELECT 1 FROM filas f WHERE f.empresa = e AND f.tabla = c.tabla)
        AND NOT EXISTS (
          SELECT 1 FROM claves_foraneas fk
          WHERE fk.tabla = c.tabla AND fk.esquema = 'public' AND fk.padre <> c.tabla
            AND NOT EXISTS (SELECT 1 FROM filas f WHERE f.empresa = e AND f.tabla = fk.padre))
      ORDER BY c.tabla
    LOOP
      nueva := pg_temp.fila(caso.empresa, caso.tabla, caso.uid);
      BEGIN
        EXECUTE pg_temp.crear(caso.tabla, nueva) || format(' RETURNING to_jsonb(%I)', caso.tabla) INTO nueva;
      EXCEPTION WHEN unique_violation THEN
        -- Un disparador ya la creó al insertar su padre.
        EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE %s', caso.tabla, pg_temp.donde(caso.tabla, nueva)) INTO STRICT nueva;
      END;
      INSERT INTO filas VALUES (caso.empresa, caso.tabla, nueva);
      avance := true;
    END LOOP;
    EXIT WHEN NOT avance;
  END LOOP;
  IF (SELECT count(*) FROM filas WHERE empresa IN ('a', 'b')) <> 2 * (SELECT count(*) FROM casos) THEN
    RAISE EXCEPTION 'No se pudo crear la fila de muestra de: %', (
      SELECT string_agg(tabla, ', ') FROM casos c WHERE NOT EXISTS (SELECT 1 FROM filas f WHERE f.tabla = c.tabla AND f.empresa = 'b'));
  END IF;
END;
$$;

-- ----------------------------------------------------------------- 1. ajena

DO $$
DECLARE
  caso record; quien record; op text; r text; ajenas text; ctids text; v_col text;
  c_id uuid := (SELECT (fila ->> 'id')::uuid FROM filas WHERE empresa = 'c' AND tabla = 'accounts');
BEGIN
  FOR caso IN SELECT c.tabla, f.fila FROM casos c JOIN filas f ON f.tabla = c.tabla AND f.empresa = 'b' LOOP
    ajenas := CASE WHEN caso.tabla = 'accounts' THEN format('id <> %L', c_id)
      WHEN caso.fila ? 'account_id' THEN format('account_id <> %L', c_id) ELSE 'true' END;
    v_col := pg_temp.columna_editable(caso.tabla);
    EXECUTE format('SELECT array_agg(ctid) FROM public.%I WHERE %s', caso.tabla, ajenas) INTO ctids;
    FOR quien IN SELECT rol, uid FROM actores WHERE empresa IN ('c', '-') UNION ALL SELECT 'sin_sesion', NULL LOOP
      FOREACH op IN ARRAY ARRAY['leer', 'crear', 'editar', 'borrar'] LOOP
        -- Sin filtro en editar y borrar: así la política de lectura no tapa un
        -- hueco en la de escritura. Se cuentan las filas ajenas que cambian.
        r := pg_temp.intento(quien.uid,
          CASE op
            WHEN 'leer' THEN format('SELECT count(*) FROM public.%I WHERE %s', caso.tabla, ajenas)
            WHEN 'crear' THEN pg_temp.crear(caso.tabla, pg_temp.fila('b', caso.tabla,
              coalesce(quien.uid, (SELECT uid FROM actores WHERE empresa = 'b' AND rol = 'owner'))))
            WHEN 'editar' THEN format('UPDATE public.%I SET %I = %s', caso.tabla, v_col, pg_temp.valor(caso.tabla, v_col, caso.fila))
            ELSE format('DELETE FROM public.%I', caso.tabla)
          END,
          CASE WHEN op IN ('editar', 'borrar') THEN format(
            'SELECT count(*) FROM unnest(%L::tid[]) v(c) WHERE NOT EXISTS (SELECT 1 FROM public.%I t WHERE t.ctid = v.c)', ctids, caso.tabla) END);
        INSERT INTO resultados VALUES ('ajena', caso.tabla, op, NULL, quien.rol, NOT pg_temp.permitido(r), r);
      END LOOP;
    END LOOP;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------- 2. propia

DO $$
DECLARE caso record; quien record; op text; r text; minimo public.account_role_enum; v_col text; esperado boolean;
BEGIN
  FOR caso IN SELECT c.*, f.fila FROM casos c JOIN filas f ON f.tabla = c.tabla AND f.empresa = 'a' LOOP
    v_col := pg_temp.columna_editable(caso.tabla);
    FOR quien IN SELECT rol, uid FROM actores WHERE empresa = 'a' LOOP
      FOREACH op IN ARRAY ARRAY['leer', 'crear', 'editar', 'borrar'] LOOP
        minimo := to_jsonb(caso) ->> op;
        r := pg_temp.intento(quien.uid, CASE op
          WHEN 'leer' THEN format('SELECT count(*) FROM public.%I WHERE %s', caso.tabla, pg_temp.donde(caso.tabla, caso.fila))
          WHEN 'crear' THEN pg_temp.crear(caso.tabla, pg_temp.fila('a', caso.tabla, quien.uid))
          WHEN 'editar' THEN format('UPDATE public.%I SET %I = %s WHERE %s', caso.tabla, v_col,
            pg_temp.valor(caso.tabla, v_col, caso.fila), pg_temp.donde(caso.tabla, caso.fila))
          ELSE format('DELETE FROM public.%I WHERE %s', caso.tabla, pg_temp.donde(caso.tabla, caso.fila)) END);
        esperado := minimo IS NOT NULL
          AND public.account_role_rank(quien.rol::public.account_role_enum) >= public.account_role_rank(minimo);
        INSERT INTO resultados VALUES ('propia', caso.tabla, op, NULL, quien.rol,
          pg_temp.permitido(r) = esperado, format('%s; se espera %s', r, CASE WHEN esperado THEN 'permitido' ELSE 'denegado' END));
      END LOOP;
    END LOOP;
  END LOOP;
END;
$$;

-- ------------------------------------------------------------ 3. referencia

DO $$
DECLARE ref record; quien record; op text; r text; nuevo uuid; ajeno text; suya text; crear text; queda text;
BEGIN
  FOR ref IN
    SELECT DISTINCT c.tabla, fk.columna, fb.fila -> fk.columna_padre AS valor, mia.fila
    FROM casos c
    JOIN claves_foraneas fk ON fk.tabla = c.tabla
    JOIN filas fa ON fa.empresa = 'a' AND fa.tabla = fk.padre
    JOIN filas fb ON fb.empresa = 'b' AND fb.tabla = fk.padre
    JOIN filas mia ON mia.empresa = 'a' AND mia.tabla = c.tabla
    WHERE fk.esquema = 'public' AND fa.fila -> fk.columna_padre <> fb.fila -> fk.columna_padre
    UNION ALL
    SELECT e.tabla, e.columna, to_jsonb(pg_temp.sustituir(e.origen)), mia.fila
    FROM referencias_extra e JOIN filas mia ON mia.empresa = 'a' AND mia.tabla = e.tabla
  LOOP
    ajeno := format('%I = %s', ref.columna, pg_temp.valor(ref.tabla, ref.columna, jsonb_build_object(ref.columna, ref.valor)));
    suya := pg_temp.donde(ref.tabla, ref.fila);
    FOR quien IN SELECT rol, uid FROM actores WHERE empresa = 'a' LOOP
      FOREACH op IN ARRAY ARRAY['crear', 'editar'] LOOP
        IF op = 'crear' THEN
          nuevo := gen_random_uuid();
          crear := pg_temp.crear(ref.tabla, pg_temp.fila('a', ref.tabla, quien.uid, jsonb_build_object(ref.columna, ref.valor)
            || CASE WHEN ref.fila ? 'id' THEN jsonb_build_object('id', nuevo) ELSE '{}' END));
          queda := CASE WHEN ref.fila ? 'id' THEN format('SELECT count(*) FROM public.%I WHERE id = %L AND %s', ref.tabla, nuevo, ajeno) END;
          r := pg_temp.intento(quien.uid, crear, queda);
          -- Si choca con la fila de muestra, se repite sin ella: un duplicado
          -- taparía el resultado de una clave foránea compuesta.
          IF r LIKE 'e=23505%' THEN
            r := pg_temp.intento(quien.uid, crear, queda, format('DELETE FROM public.%I WHERE %s', ref.tabla, suya));
          END IF;
        ELSE
          r := pg_temp.intento(quien.uid, format('UPDATE public.%I SET %s WHERE %s', ref.tabla, ajeno, suya),
            format('SELECT count(*) FROM public.%I WHERE %s AND %s', ref.tabla, suya, ajeno));
        END IF;
        -- Aquí una clave foránea compuesta o un CHECK también cumplen la regla.
        INSERT INTO resultados VALUES ('referencia', ref.tabla, op, ref.columna, quien.rol,
          r LIKE 'e=23503%' OR r LIKE 'e=23514%' OR NOT pg_temp.permitido(r), r);
      END LOOP;
    END LOOP;
  END LOOP;
END;
$$;

-- --------------------------------------------------------------- 4. storage

-- `carpeta`: `empresa` es `account-<id>`; `persona` es el id del usuario.
-- `escribir`: rol mínimo para subir y borrar en la carpeta de su empresa.
CREATE TEMP TABLE buckets (bucket text, carpeta text, escribir public.account_role_enum);
INSERT INTO buckets VALUES
  ('avatars', 'persona', NULL),
  ('flow-media', 'empresa', 'agent'),
  ('flow-media', 'persona', NULL),
  ('chat-media', 'empresa', 'agent'),
  ('brand-assets', 'empresa', 'owner');

DO $$
DECLARE
  caso record; quien record; op text; r text; carpeta_de text; objeto text; suya boolean; esperado boolean;
BEGIN
  IF EXISTS (SELECT id FROM storage.buckets EXCEPT SELECT bucket FROM buckets) THEN
    RAISE EXCEPTION 'Hay un bucket sin caso en la matriz';
  END IF;
  FOR caso IN SELECT * FROM buckets LOOP
    carpeta_de := CASE caso.carpeta WHEN 'empresa' THEN pg_temp.sustituir('account-{a.accounts.id}') ELSE pg_temp.sustituir('{a.agent}') END;
    objeto := carpeta_de || '/' || caso.bucket || '-' || caso.carpeta || '.bin';
    INSERT INTO storage.objects (bucket_id, name) VALUES (caso.bucket, objeto);
    FOR quien IN SELECT empresa, rol, uid FROM actores WHERE empresa <> 'b' UNION ALL SELECT '-', 'sin_sesion', NULL LOOP
      suya := CASE caso.carpeta WHEN 'empresa' THEN quien.empresa = 'a' ELSE quien.empresa = 'a' AND quien.rol = 'agent' END;
      FOREACH op IN ARRAY ARRAY['leer', 'crear', 'reemplazar', 'borrar'] LOOP
        r := pg_temp.intento(quien.uid, CASE op
          WHEN 'leer' THEN format('SELECT count(*) FROM storage.objects WHERE bucket_id = %L AND name = %L', caso.bucket, objeto)
          -- Como la API de Storage: con RETURNING, que también exige leer.
          WHEN 'crear' THEN format('INSERT INTO storage.objects (bucket_id, name) VALUES (%L, %L) RETURNING *', caso.bucket, objeto || '.nuevo')
          WHEN 'reemplazar' THEN format('INSERT INTO storage.objects (bucket_id, name) VALUES (%L, %L)
            ON CONFLICT (bucket_id, name) DO UPDATE SET metadata = ''{}'' RETURNING *', caso.bucket, objeto)
          ELSE format('DELETE FROM storage.objects WHERE bucket_id = %L AND name = %L', caso.bucket, objeto) END);
        esperado := suya AND (op = 'leer' OR caso.escribir IS NULL
          OR public.account_role_rank(quien.rol::public.account_role_enum) >= public.account_role_rank(caso.escribir));
        INSERT INTO resultados VALUES ('storage', caso.bucket, op, caso.carpeta,
          CASE quien.empresa WHEN 'a' THEN quien.rol ELSE quien.rol || ' ajeno' END,
          pg_temp.permitido(r) = esperado, format('%s; se espera %s', r, CASE WHEN esperado THEN 'permitido' ELSE 'denegado' END));
      END LOOP;
    END LOOP;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------- 5. reglas

INSERT INTO reglas (hallazgo, rol, sin_permisos, sentencia, descripcion) VALUES
  (NULL, 'viewer', '{}', $q$UPDATE public.profiles SET account_role = 'owner' WHERE user_id = '{a.viewer}'$q$, 'el rol propio solo cambia por la función de miembros'),
  (NULL, 'viewer', '{}', $q$UPDATE public.profiles SET account_id = '{b.accounts.id}' WHERE user_id = '{a.viewer}'$q$, 'la empresa propia solo cambia por invitación o baja'),
  (NULL, 'owner', '{}', $q$SELECT 1 FROM (SELECT public.set_member_role('{b.agent}', 'viewer')) x$q$, 'el rol de un miembro lo cambia su empresa'),
  (NULL, 'owner', '{}', $q$SELECT 1 FROM (SELECT public.remove_account_member('{b.agent}')) x$q$, 'a un miembro lo da de baja su empresa'),
  (NULL, 'owner', '{}', $q$SELECT 1 FROM (SELECT public.transfer_account_ownership('{b.agent}')) x$q$, 'la propiedad se transfiere dentro de la empresa'),
  (NULL, 'owner', '{}', $q$SELECT 1 FROM (SELECT public.set_workspace_role_permission('{b.accounts.id}', 'agent', 'contacts.write', false)) x$q$, 'los permisos los configura su empresa'),
  (NULL, 'owner', '{}', $q$UPDATE public.whatsapp_config SET phone_number_id = 'x' WHERE id = '{a.whatsapp_config.id}'$q$, 'whatsapp_config.phone_number_id lo escribe el servidor'),
  (NULL, 'owner', '{}', $q$UPDATE public.whatsapp_config SET waba_id = 'x' WHERE id = '{a.whatsapp_config.id}'$q$, 'whatsapp_config.waba_id lo escribe el servidor'),
  (NULL, 'owner', '{}', $q$UPDATE public.whatsapp_config SET meta_app_id = 'x' WHERE id = '{a.whatsapp_config.id}'$q$, 'whatsapp_config.meta_app_id lo escribe el servidor'),
  (NULL, 'owner', '{}', $q$UPDATE public.whatsapp_config SET webhook_token = 'x' WHERE id = '{a.whatsapp_config.id}'$q$, 'whatsapp_config.webhook_token lo escribe el servidor'),
  (NULL, 'agent', '{}', $q$INSERT INTO public.messages (conversation_id, sender_type) VALUES ('{a.conversations.id}', 'customer')$q$, 'los mensajes del cliente los escribe el servidor'),
  (NULL, 'agent', '{}', $q$INSERT INTO public.messages (conversation_id, sender_type) VALUES ('{a.conversations.id}', 'bot')$q$, 'los mensajes automáticos los escribe el servidor'),
  (NULL, 'agent', '{}', $q$INSERT INTO public.messages (conversation_id, sender_type, sender_id) VALUES ('{a.conversations.id}', 'agent', '{a.owner}')$q$, 'quien envía un mensaje figura como su autor'),
  (NULL, 'agent', '{}', $q$UPDATE public.messages SET sender_id = '{a.owner}' WHERE id = '{a.messages.id}'$q$, 'el autor de un mensaje no se edita'),
  (NULL, 'agent', '{}', $q$INSERT INTO public.message_reactions (message_id, conversation_id, actor_type, actor_id, emoji) VALUES ('{a.messages.id}', '{a.conversations.id}', 'customer', '{a.contacts.id}', 'x')$q$, 'las reacciones del cliente las escribe el servidor'),
  (NULL, 'agent', '{}', $q$INSERT INTO public.message_reactions (message_id, conversation_id, actor_type, actor_id, emoji) VALUES ('{a.messages.id}', '{a.conversations.id}', 'agent', '{a.admin}', 'x')$q$, 'quien reacciona figura como su autor'),
  (NULL, 'owner', '{}', $q$UPDATE public.message_reactions SET actor_type = 'customer', actor_id = '{a.contacts.id}' WHERE id = '{a.message_reactions.id}'$q$, 'el autor de una reacción no se edita'),
  (NULL, 'agent', '{contacts.read}', $q$SELECT count(*) FROM public.attribution_events$q$, 'attribution_events respeta la lectura retirada'),
  (NULL, 'agent', '{conversations.read}', $q$SELECT count(*) FROM public.conversation_ads$q$, 'conversation_ads respeta la lectura retirada'),
  (NULL, 'agent', '{contacts.read}', $q$SELECT count(*) FROM public.broadcast_recipients$q$, 'broadcast_recipients respeta la lectura retirada'),
  (NULL, 'agent', '{conversations.read}', $q$SELECT count(*) FROM public.automation_logs$q$, 'automation_logs respeta la lectura retirada'),
  (NULL, 'admin', '{reports.read}', $q$SELECT count(*) FROM public.ai_usage_log$q$, 'ai_usage_log respeta la lectura retirada'),
  (NULL, 'agent', '{members.read}', $q$SELECT count(*) FROM public.member_presence$q$, 'member_presence respeta la lectura retirada'),
  (NULL, 'admin', '{}', $q$SELECT 1 FROM (SELECT public.set_workspace_role_permission('{a.accounts.id}', 'admin', 'members.manage', true)) x$q$, 'solo el propietario delega members.manage'),
  (NULL, 'admin', '{}', $q$SELECT 1 FROM (SELECT public.set_workspace_role_permission('{a.accounts.id}', 'admin', 'contacts.export', true)) x$q$, 'solo el propietario delega contacts.export');

-- ---------------------------------------------------------------- resultado

DO $$
DECLARE regla record; r text;
BEGIN
  FOR regla IN SELECT g.*, x.uid FROM reglas g JOIN actores x ON x.empresa = 'a' AND x.rol = g.rol LOOP
    INSERT INTO public.workspace_role_permissions (account_id, role, permission, allowed)
      SELECT (f.fila ->> 'id')::uuid, regla.rol::public.account_role_enum, p, false
      FROM filas f, unnest(regla.sin_permisos) p WHERE f.empresa = 'a' AND f.tabla = 'accounts';
    r := pg_temp.intento(regla.uid, pg_temp.sustituir(regla.sentencia));
    INSERT INTO resultados VALUES ('regla', regla.descripcion, regla.hallazgo, NULL, regla.rol, r LIKE 'e=22023%' OR NOT pg_temp.permitido(r), r);
    DELETE FROM public.workspace_role_permissions WHERE permission = ANY (regla.sin_permisos);
  END LOOP;
END;
$$;

DO $$
DECLARE fallos text; cerrados text; n_pendientes integer;
BEGIN
  CREATE TEMP TABLE veredicto ON COMMIT DROP AS
  SELECT r.*, coalesce(p.hallazgo, CASE WHEN r.seccion = 'regla' THEN r.operacion END) AS hallazgo
  FROM resultados r
  LEFT JOIN pendientes p ON p.tabla = r.tabla AND p.operacion = r.operacion AND p.columna IS NOT DISTINCT FROM r.columna
    AND r.seccion IN ('referencia', 'storage');

  SELECT string_agg(format('  %s | %s | %s | %s | %s', seccion, concat_ws('.', tabla, columna), operacion, rol, detalle), E'\n' ORDER BY seccion, tabla, operacion, columna, rol)
    INTO fallos FROM veredicto WHERE NOT cumple AND hallazgo IS NULL;

  -- Un pendiente que ya se cumple para todos los roles sobra en la lista.
  SELECT string_agg(format('  %s | %s | %s', hallazgo, concat_ws('.', tabla, columna), operacion), E'\n' ORDER BY hallazgo, tabla, columna)
    INTO cerrados FROM (
      SELECT hallazgo, tabla, columna, operacion FROM veredicto WHERE hallazgo IS NOT NULL
      GROUP BY 1, 2, 3, 4 HAVING bool_and(cumple)) c;
  IF EXISTS (SELECT 1 FROM pendientes p WHERE NOT EXISTS (SELECT 1 FROM veredicto v WHERE v.hallazgo = p.hallazgo
      AND v.tabla = p.tabla AND v.operacion = p.operacion AND v.columna IS NOT DISTINCT FROM p.columna)) THEN
    RAISE EXCEPTION 'Hay un pendiente que no corresponde a ningún caso de la matriz';
  END IF;

  IF fallos IS NOT NULL OR cerrados IS NOT NULL THEN
    RAISE EXCEPTION E'Matriz de aislamiento\n%', concat_ws(E'\n',
      E'Reglas incumplidas (sección | tabla | operación | rol | resultado):\n' || fallos,
      E'Pendientes ya cerrados; retíralos de la lista:\n' || cerrados);
  END IF;
  SELECT count(DISTINCT (hallazgo, tabla, operacion, columna)) INTO n_pendientes FROM veredicto WHERE hallazgo IS NOT NULL;
  RAISE NOTICE 'Matriz de aislamiento: % comprobaciones en % tablas, % pendientes conocidos',
    (SELECT count(*) FROM resultados), (SELECT count(*) FROM casos), n_pendientes;
END;
$$;

ROLLBACK;
