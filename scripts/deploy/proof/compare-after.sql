-- Compara, columna a columna, lo que habia antes con lo que hay ahora.
-- Falla si falta o sobra una fila, o si cambio algo fuera de lo esperado.
DO $$
DECLARE t text; cols text; n bigint; checked int := 0; changed text; c text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'proof_before' AND tablename <> 'schema_release' LOOP
    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO cols
      FROM information_schema.columns WHERE table_schema = 'proof_before' AND table_name = t;
    EXECUTE format('SELECT abs((SELECT count(*) FROM public.%1$I) - (SELECT count(*) FROM proof_before.%1$I))', t) INTO n;
    IF n <> 0 THEN RAISE EXCEPTION '%: cambio el numero de filas (%)', t, n; END IF;
    EXECUTE format('SELECT count(*) FROM (SELECT %1$s FROM proof_before.%2$I EXCEPT ALL SELECT %1$s FROM public.%2$I) d', cols, t) INTO n;
    checked := checked + 1;
    IF n > 0 THEN
      changed := '';
      FOR c IN SELECT column_name FROM information_schema.columns WHERE table_schema = 'proof_before' AND table_name = t LOOP
        EXECUTE format('SELECT count(*) FROM (SELECT %1$I FROM proof_before.%2$I EXCEPT ALL SELECT %1$I FROM public.%2$I) d', c, t) INTO n;
        IF n > 0 THEN changed := changed || format(' %s(%s filas)', c, n); END IF;
      END LOOP;
      RAISE NOTICE 'CAMBIO en %:%', t, changed;
      IF t <> 'conversations' OR changed !~ '^ updated_at\(\d+ filas\)$' THEN
        RAISE EXCEPTION '%: cambio inesperado en datos existentes:%', t, changed;
      END IF;
    END IF;
  END LOOP;
  RAISE NOTICE 'Filas y columnas previas intactas en % tablas', checked;

  -- Toda pausa vieja queda marcada como legacy, y ninguna otra.
  SELECT count(*) INTO n FROM public.conversations
    WHERE ai_autoreply_disabled IS DISTINCT FROM (ai_pause_reason IS NOT DISTINCT FROM 'legacy');
  IF n <> 0 THEN RAISE EXCEPTION '% pausas mal clasificadas', n; END IF;
  -- El tope de cada empresa ya se comparo arriba, como cualquier columna.
  IF EXISTS (SELECT 1 FROM public.ai_configs WHERE auto_reply_unlimited) THEN
    RAISE EXCEPTION 'No se respeto el tope de respuestas de cada empresa';
  END IF;
  -- Una linea conocida por llamada, y siempre la de su propia empresa.
  IF EXISTS (SELECT 1 FROM public.call_sessions s JOIN public.whatsapp_config w USING (account_id)
             WHERE s.phone_number_id IS DISTINCT FROM w.phone_number_id) THEN
    RAISE EXCEPTION 'Llamada sin linea o con la linea de otra empresa';
  END IF;
  -- Las funciones nuevas vienen apagadas.
  IF EXISTS (SELECT 1 FROM public.call_workspace_settings) OR EXISTS (SELECT 1 FROM public.workspace_role_permissions) THEN
    RAISE EXCEPTION 'La actualizacion activo algo por su cuenta';
  END IF;
END $$;

-- Una pausa vieja no revive, ni con mensaje, ni con llamada perdida, ni
-- con respuestas ilimitadas, ni tras un cierre y reapertura.
BEGIN;
UPDATE public.ai_configs SET auto_reply_unlimited = true;
UPDATE public.conversations SET status = 'closed' WHERE ai_autoreply_disabled AND status = 'open';
UPDATE public.conversations SET status = 'open' WHERE ai_autoreply_disabled;
DO $$
DECLARE c record; n int := 0;
BEGIN
  FOR c IN SELECT * FROM public.conversations WHERE ai_pause_reason = 'legacy' LOOP
    IF EXISTS (SELECT 1 FROM public.begin_ai_reply(c.account_id, c.id, c.contact_id, 'message', 'm' || c.id, now()))
       OR EXISTS (SELECT 1 FROM public.begin_ai_reply(c.account_id, c.id, c.contact_id, 'missed_call', 'c' || c.id, now())) THEN
      RAISE EXCEPTION 'La pausa vieja de % se reactivo', c.id;
    END IF;
    n := n + 1;
  END LOOP;
  IF n <> (SELECT count(*) FROM proof_before.conversations WHERE ai_autoreply_disabled) THEN
    RAISE EXCEPTION 'Se esperaban otras pausas (%)', n;
  END IF;
  RAISE NOTICE '% pausas viejas protegidas', n;
END $$;
ROLLBACK;
