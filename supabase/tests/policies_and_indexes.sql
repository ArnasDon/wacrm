-- Forma de las políticas, índices y coste de las lecturas habituales.
--
--   psql -v ON_ERROR_STOP=1 < supabase/tests/policies_and_indexes.sql
--
-- Solo en una base local con todas las migraciones aplicadas. Se revierte al
-- terminar. Quién puede hacer qué lo comprueba isolation_matrix.sql; aquí, que
-- preguntarlo no cueste más cuantas más filas haya (DB-001, DB-002, DB-003).
--
-- SI FALLA UNA POLÍTICA NUEVA: comparar la empresa de la fila con
-- `(SELECT public.member_account('rol'))` o `(SELECT public.permitted_account('permiso'))`,
-- escribir `(SELECT auth.uid())` y no usar FOR ALL en una tabla que ya tenga
-- política de lectura.

BEGIN;

-- ---------------------------------------------------------------- 1. forma

DO $$
DECLARE v_bad text;
BEGIN
  WITH politicas AS (
    SELECT c.relname, p.polname, p.polcmd, p.polpermissive,
      -- Sin lo que ya va dentro de un SELECT propio: eso se calcula una vez.
      regexp_replace(concat_ws(' ', pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)),
        '\( SELECT (auth\.uid|member_account|permitted_account)\([^()]*\) AS \w+\)', '', 'g') AS por_fila
    FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
    WHERE c.relnamespace = 'public'::regnamespace
      -- Depende del rol de cada invitación.
      AND c.relname <> 'account_invitations'
  )
  SELECT string_agg(format('%s.%s: %s', relname, polname, CASE WHEN polcmd = '*' THEN 'FOR ALL' ELSE por_fila END), E'\n') INTO v_bad
  FROM politicas
  WHERE (polcmd = '*' AND polpermissive)
    OR por_fila ~ '(auth\.uid|member_account|permitted_account|is_account_member|has_account_permission)\(';
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION E'Políticas que se preguntan por cada fila:\n%', v_bad; END IF;
END;
$$;

-- -------------------------------------------------------------- 2. índices

DO $$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(indexrelid::regclass::text, ', ') INTO v_bad
  FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
  WHERE c.relnamespace = 'public'::regnamespace AND NOT i.indisvalid;
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Índices a medias: %', v_bad; END IF;

  SELECT string_agg(format('%s(%s)', tabla, columnas), ', ') INTO v_bad
  FROM (VALUES
    ('messages', 'conversation_id, created_at DESC, id DESC'),
    ('messages', 'created_at'),
    ('contacts', 'account_id, created_at DESC, id DESC'),
    ('conversations', 'account_id, last_message_at DESC NULLS LAST, id DESC'),
    ('automation_logs', 'account_id, created_at DESC'),
    ('broadcast_recipients', 'contact_id'),
    ('deals', 'contact_id'),
    ('notifications', 'contact_id'),
    ('notifications', 'conversation_id'),
    ('contact_notes', 'contact_id'),
    ('automation_logs', 'contact_id'),
    ('flow_runs', 'last_prompt_message_id')
  ) AS pedido(tabla, columnas)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_indexes x WHERE x.schemaname = 'public' AND x.tablename = tabla
      AND strpos(x.indexdef, 'USING btree (' || columnas || ')') > 0);
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Faltan índices: %', v_bad; END IF;

  -- En las tablas que más crecen, ninguno que sea el principio de otro.
  SELECT string_agg(format('%s (lo cubre %s)', a.indexrelid::regclass, b.indexrelid::regclass), ', ') INTO v_bad
  FROM pg_index a JOIN pg_index b ON b.indrelid = a.indrelid AND b.indexrelid <> a.indexrelid
  WHERE a.indrelid = ANY (ARRAY['public.messages', 'public.contacts', 'public.conversations', 'public.contact_tags', 'public.broadcast_recipients', 'public.automation_logs']::regclass[])
    AND NOT a.indisunique AND a.indpred IS NULL AND b.indpred IS NULL AND a.indexprs IS NULL AND b.indexprs IS NULL
    AND a.indnkeyatts < b.indnkeyatts
    AND (a.indkey::int2[])[0:a.indnkeyatts - 1] = (b.indkey::int2[])[0:a.indnkeyatts - 1]
    AND (a.indoption::int2[])[0:a.indnkeyatts - 1] = (b.indoption::int2[])[0:a.indnkeyatts - 1];
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Índices repetidos: %', v_bad; END IF;
END;
$$;

-- ---------------------------------------------------------------- 3. coste

-- Dos empresas con 3.000 contactos, 3.000 conversaciones, 30.000 mensajes y
-- 10.000 destinatarios cada una.
INSERT INTO auth.users (id, email, email_confirmed_at)
SELECT md5('plans:' || e)::uuid, 'plans-' || e || '@example.invalid', now() FROM unnest(ARRAY['a', 'b']) e;
CREATE TEMP TABLE empresas AS
SELECT e, p.user_id AS uid, p.account_id AS cuenta FROM unnest(ARRAY['a', 'b']) e JOIN public.profiles p ON p.user_id = md5('plans:' || e)::uuid;

ALTER TABLE public.contacts DISABLE TRIGGER USER;
ALTER TABLE public.conversations DISABLE TRIGGER USER;
ALTER TABLE public.messages DISABLE TRIGGER USER;
ALTER TABLE public.broadcast_recipients DISABLE TRIGGER USER;

INSERT INTO public.contacts (id, user_id, account_id, phone, created_at)
SELECT md5(e || 'c' || n)::uuid, uid, cuenta, '519' || CASE e WHEN 'a' THEN 1 ELSE 2 END || lpad(n::text, 7, '0'), now() - n * interval '1 hour'
FROM empresas, generate_series(1, 3000) n;
INSERT INTO public.conversations (id, user_id, account_id, contact_id, last_message_at)
SELECT md5(e || 'v' || n)::uuid, uid, cuenta, md5(e || 'c' || n)::uuid, now() - n * interval '1 minute'
FROM empresas, generate_series(1, 3000) n;
-- La primera conversación tiene 3.000; las demás, nueve.
INSERT INTO public.messages (conversation_id, sender_type, content_text, created_at)
SELECT md5(e || 'v' || CASE WHEN n <= 3000 THEN 1 ELSE 2 + n % 2999 END)::uuid, CASE n % 2 WHEN 0 THEN 'agent' ELSE 'customer' END, 'hola', now() - n * interval '10 minutes'
FROM empresas, generate_series(1, 30000) n ORDER BY n DESC;
INSERT INTO public.broadcasts (id, user_id, account_id, name, template_name)
SELECT md5(e || 'b' || n)::uuid, uid, cuenta, 'campaña', 'x' FROM empresas, generate_series(1, 5) n;
INSERT INTO public.broadcast_recipients (broadcast_id, contact_id, status)
SELECT md5(e || 'b' || (1 + n % 5))::uuid, md5(e || 'c' || (1 + n % 3000))::uuid, 'sent' FROM empresas, generate_series(1, 10000) n;
ANALYZE public.contacts, public.conversations, public.messages, public.broadcasts, public.broadcast_recipients;

-- Máximos holgados: lo que dejan a medias otras pruebas también ocupa páginas.
-- Con las políticas por fila o sin los índices se superan varias veces.
CREATE TEMP TABLE lecturas (nombre text, papel text, maximo integer, consulta text);
INSERT INTO lecturas VALUES
  ('contactos, primera página', 'authenticated', 100, 'SELECT * FROM public.contacts ORDER BY created_at DESC LIMIT 25'),
  ('contactos, total', 'authenticated', 2000, 'SELECT count(*) FROM public.contacts'),
  ('bandeja, primera página', 'authenticated', 1000, 'SELECT * FROM public.conversations ORDER BY last_message_at DESC NULLS LAST, id DESC LIMIT 100'),
  ('hilo largo, primera página', 'authenticated', 2500, format('SELECT * FROM public.messages WHERE conversation_id = %L ORDER BY created_at DESC, id DESC LIMIT 500', md5('av1')::uuid)),
  ('panel, últimos mensajes', 'authenticated', 3000, $q$SELECT * FROM public.messages WHERE sender_type = 'customer' ORDER BY created_at DESC LIMIT 10$q$),
  ('campaña, destinatarios', 'authenticated', 2500, format('SELECT id, status FROM public.broadcast_recipients WHERE broadcast_id = %L', md5('ab1')::uuid)),
  ('mensaje entrante, campañas del contacto', 'service_role', 50, format($q$SELECT r.id FROM public.broadcast_recipients r JOIN public.broadcasts b ON b.id = r.broadcast_id
     WHERE r.contact_id = %L AND b.account_id = %L AND r.status IN ('sent', 'delivered', 'read') ORDER BY r.created_at DESC LIMIT 1$q$, md5('ac7')::uuid, (SELECT cuenta FROM empresas WHERE e = 'a')));
GRANT SELECT ON lecturas TO authenticated, service_role;

DO $$
DECLARE l record; plan json; leidas integer; caras text := '';
BEGIN
  FOR l IN SELECT * FROM lecturas LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', md5('plans:a')::uuid, 'role', l.papel)::text, true),
      set_config('role', l.papel, true);
    -- La primera vez en la sesión también lee el catálogo: cuenta la segunda.
    FOR vez IN 1..2 LOOP
      EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || l.consulta INTO plan;
    END LOOP;
    PERFORM set_config('role', 'none', true);
    leidas := (plan -> 0 -> 'Plan' ->> 'Shared Hit Blocks')::integer + (plan -> 0 -> 'Plan' ->> 'Shared Read Blocks')::integer;
    RAISE NOTICE '%: % páginas (máximo %)', l.nombre, leidas, l.maximo;
    IF leidas > l.maximo THEN caras := caras || format(E'\n  %s: %s páginas, máximo %s', l.nombre, leidas, l.maximo); END IF;
  END LOOP;
  IF caras <> '' THEN RAISE EXCEPTION 'Lecturas que cuestan de más:%', caras; END IF;
END;
$$;

ROLLBACK;
