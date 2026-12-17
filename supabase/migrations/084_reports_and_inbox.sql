-- ============================================================
-- 084_reports_and_inbox
--
--   1. Cifras del panel, embudos, anuncios y consumo de IA, sumadas en la
--      base, por moneda y con la zona horaria de la empresa.
--   2. Bandeja: un pulso con lo que cambió, la búsqueda y los filtros por
--      páginas, y los conteos de las colas.
--   3. Reparto de negocios con la carga completa.
--
-- Todas son SECURITY INVOKER: cada persona obtiene lo que sus permisos le
-- dejan leer fila a fila, ni más ni menos. Las que devuelven jsonb lo hacen
-- para no depender del límite de filas de la API.
--
-- Se aplica ANTES de desplegar. Solo añade funciones: la aplicación anterior
-- no las llama y sigue igual. Necesita la 080. Idempotente. Ejecutar en una
-- transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Informes
-- ------------------------------------------------------------

-- Empresa de quien pregunta, con su zona horaria y el inicio de su día.
CREATE OR REPLACE FUNCTION public.report_scope(
  OUT account_id uuid, OUT time_zone text, OUT today timestamp
) LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT a.id, a.timezone, date_trunc('day', now() AT TIME ZONE a.timezone)
  FROM public.profiles p JOIN public.accounts a ON a.id = p.account_id
  WHERE p.user_id = (SELECT auth.uid());
$$;

-- `deals.currency` no tiene restricción: 'usd' y ' USD' son la misma moneda.
CREATE OR REPLACE FUNCTION public.currency_code(p_currency text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT coalesce(nullif(upper(btrim(p_currency)), ''), 'USD');
$$;

CREATE OR REPLACE FUNCTION public.dashboard_metrics() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT s.account_id,
      s.today AT TIME ZONE s.time_zone AS today,
      (s.today - interval '1 day') AT TIME ZONE s.time_zone AS yesterday
    FROM public.report_scope() s
  ), chats AS (
    SELECT count(*) AS open,
      count(*) FILTER (WHERE c.created_at >= me.today) AS new_today,
      count(*) FILTER (WHERE c.created_at >= me.yesterday AND c.created_at < me.today) AS new_yesterday
    FROM me JOIN public.conversations c ON c.account_id = me.account_id AND c.status = 'open'
  ), people AS (
    SELECT count(*) FILTER (WHERE k.created_at >= me.today) AS today,
      count(*) FILTER (WHERE k.created_at < me.today) AS yesterday
    FROM me JOIN public.contacts k ON k.account_id = me.account_id AND k.created_at >= me.yesterday
  ), sent AS (
    SELECT count(*) FILTER (WHERE m.created_at >= (SELECT today FROM me)) AS today,
      count(*) FILTER (WHERE m.created_at < (SELECT today FROM me)) AS yesterday
    FROM public.messages m
    WHERE m.sender_type = 'agent' AND m.created_at >= (SELECT yesterday FROM me)
  ), money AS (
    SELECT public.currency_code(d.currency) AS currency, count(*) AS deals, sum(d.value) AS value
    FROM me JOIN public.deals d ON d.account_id = me.account_id AND d.status = 'open'
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'open_conversations', chats.open,
    'new_conversations_today', chats.new_today,
    'new_conversations_yesterday', chats.new_yesterday,
    'contacts_today', people.today,
    'contacts_yesterday', people.yesterday,
    'messages_today', sent.today,
    'messages_yesterday', sent.yesterday,
    'open_deals', (SELECT coalesce(jsonb_agg(to_jsonb(money) ORDER BY deals DESC, currency), '[]'::jsonb) FROM money)
  ) FROM chats, people, sent;
$$;

-- Mensajes por día de la empresa, con los días sin actividad a cero.
CREATE OR REPLACE FUNCTION public.dashboard_message_series(p_days integer) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT s.time_zone, s.today,
      (s.today - make_interval(days => least(greatest(p_days, 1), 366) - 1)) AS first_day
    FROM public.report_scope() s
  ), counted AS (
    SELECT (m.created_at AT TIME ZONE (SELECT time_zone FROM me))::date AS day,
      count(*) FILTER (WHERE m.sender_type = 'customer') AS incoming,
      count(*) FILTER (WHERE m.sender_type <> 'customer') AS outgoing
    FROM public.messages m
    WHERE m.created_at >= (SELECT first_day AT TIME ZONE time_zone FROM me)
    GROUP BY 1
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'day', d.day::date, 'incoming', coalesce(c.incoming, 0), 'outgoing', coalesce(c.outgoing, 0)
  ) ORDER BY d.day), '[]'::jsonb)
  FROM me CROSS JOIN LATERAL generate_series(me.first_day, me.today, interval '1 day') AS d(day)
  LEFT JOIN counted c ON c.day = d.day::date;
$$;

-- Negocios abiertos por etapa y moneda, en el orden de las etapas.
CREATE OR REPLACE FUNCTION public.dashboard_open_deals() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH totals AS (
    SELECT d.stage_id, public.currency_code(d.currency) AS currency, count(*) AS deals, sum(d.value) AS value
    FROM public.deals d
    WHERE d.account_id = (SELECT account_id FROM public.report_scope()) AND d.status = 'open'
    GROUP BY 1, 2
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'name', s.name, 'color', s.color, 'currency', t.currency, 'deals', t.deals, 'value', t.value
  ) ORDER BY s.position, s.id, t.currency), '[]'::jsonb)
  FROM totals t JOIN public.pipeline_stages s ON s.id = t.stage_id;
$$;

-- Minutos entre el primer mensaje sin contestar de un cliente y la respuesta
-- siguiente, en los últimos 14 días. Varios mensajes seguidos cuentan una vez.
CREATE OR REPLACE FUNCTION public.dashboard_response_time() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (SELECT * FROM public.report_scope()),
  recent AS (
    SELECT m.conversation_id, m.created_at, m.id, m.sender_type = 'customer' AS inbound,
      lag(m.sender_type = 'customer') OVER thread AS previous
    FROM public.messages m
    WHERE m.created_at >= (SELECT (today - interval '13 days') AT TIME ZONE time_zone FROM me)
    WINDOW thread AS (PARTITION BY m.conversation_id ORDER BY m.created_at, m.id)
  ), turns AS (
    SELECT inbound, created_at,
      lead(created_at) OVER (PARTITION BY conversation_id ORDER BY created_at, id) AS answered_at
    FROM recent WHERE inbound IS DISTINCT FROM previous
  ), samples AS (
    SELECT t.created_at AT TIME ZONE me.time_zone AS asked,
      extract(epoch FROM t.answered_at - t.created_at)::double precision / 60 AS minutes,
      date_trunc('week', me.today) AS week
    FROM turns t CROSS JOIN me WHERE t.inbound AND t.answered_at IS NOT NULL
  ), days AS (
    SELECT extract(isodow FROM asked)::int - 1 AS dow, avg(minutes) AS minutes, count(*) AS samples
    FROM samples GROUP BY 1
  )
  SELECT jsonb_build_object(
    'days', (SELECT jsonb_agg(jsonb_build_object(
      'dow', n, 'minutes', days.minutes, 'samples', coalesce(days.samples, 0)) ORDER BY n)
      FROM generate_series(0, 6) n LEFT JOIN days ON days.dow = n),
    'this_week', (SELECT avg(minutes) FROM samples WHERE asked >= week),
    'last_week', (SELECT avg(minutes) FROM samples WHERE asked < week AND asked >= week - interval '7 days')
  );
$$;

-- Un embudo entero, sin repetir negocios: cada fila es una etapa, un
-- vendedor, un estado y una moneda. `closed_this_month` son los ganados o
-- perdidos desde el día 1 del mes de la empresa.
CREATE OR REPLACE FUNCTION public.pipeline_summary(p_pipeline_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT account_id, date_trunc('month', today) AT TIME ZONE time_zone AS month_start
    FROM public.report_scope()
  )
  SELECT coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb) FROM (
    SELECT d.stage_id, d.assigned_to, coalesce(d.status, 'open') AS status,
      public.currency_code(d.currency) AS currency,
      count(*) AS deals, sum(d.value) AS value,
      count(*) FILTER (WHERE d.status IN ('won', 'lost')
        AND coalesce(d.closed_at, d.updated_at, d.created_at) >= me.month_start) AS closed_this_month
    FROM me JOIN public.deals d ON d.account_id = me.account_id AND d.pipeline_id = p_pipeline_id
    GROUP BY 1, 2, 3, 4
  ) g;
$$;

-- Los negocios más recientes de cada etapa, para abrir el tablero.
CREATE OR REPLACE FUNCTION public.pipeline_board(
  p_pipeline_id uuid, p_assigned_to uuid DEFAULT NULL, p_per_stage integer DEFAULT 50
) RETURNS SETOF public.deals
LANGUAGE sql STABLE ROWS 250 SET search_path = '' AS $$
  SELECT d.* FROM public.pipeline_stages s
  CROSS JOIN LATERAL (
    SELECT * FROM public.deals d
    WHERE d.stage_id = s.id AND (p_assigned_to IS NULL OR d.assigned_to = p_assigned_to)
    ORDER BY d.created_at DESC, d.id DESC
    LIMIT least(greatest(p_per_stage, 1), 1000)
  ) d
  WHERE s.pipeline_id = p_pipeline_id;
$$;

-- Cada campaña con su gasto y sus ventas por moneda. El gasto va por días
-- del calendario de la empresa; contactos y ventas, por instante.
CREATE OR REPLACE FUNCTION public.campaign_report(p_since timestamptz, p_until timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT account_id, (p_since AT TIME ZONE time_zone)::date AS first_day, (p_until AT TIME ZONE time_zone)::date AS last_day
    FROM public.report_scope()
  ), spend AS (
    SELECT campaign_id, jsonb_agg(jsonb_build_object('currency', currency, 'value', spend) ORDER BY currency) AS spend,
      sum(impressions) AS impressions, sum(clicks) AS clicks, sum(messaging_started) AS messaging_started
    FROM (
      SELECT m.campaign_id, public.currency_code(m.currency) AS currency, sum(m.spend) AS spend,
        sum(m.impressions) AS impressions, sum(m.clicks) AS clicks, sum(m.messaging_started) AS messaging_started
      FROM me JOIN public.ad_metrics_daily m
        ON m.account_id = me.account_id AND m.date BETWEEN me.first_day AND me.last_day
      GROUP BY 1, 2
    ) by_currency GROUP BY campaign_id
  ), attributed AS MATERIALIZED (
    -- Una sola lectura de cada tabla: los permisos se comprueban fila a fila.
    SELECT k.id, k.source_campaign_id AS external_id, k.created_at
    FROM public.contacts k
    WHERE k.account_id = (SELECT account_id FROM me) AND k.source_campaign_id IS NOT NULL
  ), won AS MATERIALIZED (
    SELECT d.contact_id, public.currency_code(d.currency) AS currency, d.value
    FROM public.deals d
    WHERE d.account_id = (SELECT account_id FROM me) AND d.status = 'won' AND d.closed_at BETWEEN p_since AND p_until
  ), leads AS (
    SELECT external_id, count(*) AS leads FROM attributed
    WHERE created_at BETWEEN p_since AND p_until GROUP BY 1
  ), sales AS (
    SELECT external_id, sum(deals) AS deals,
      jsonb_agg(jsonb_build_object('currency', currency, 'value', value) ORDER BY currency) AS revenue
    FROM (
      SELECT a.external_id, won.currency, count(*) AS deals, sum(won.value) AS value
      FROM won JOIN attributed a ON a.id = won.contact_id
      GROUP BY 1, 2
    ) by_currency GROUP BY external_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'platform', coalesce(a.platform, 'other'),
    'effective_status', c.effective_status, 'currency', public.currency_code(c.currency), 'is_manual', c.is_manual,
    'spend', coalesce(spend.spend, '[]'::jsonb), 'impressions', coalesce(spend.impressions, 0),
    'clicks', coalesce(spend.clicks, 0), 'messaging_started', spend.messaging_started,
    'leads', coalesce(leads.leads, 0), 'deals_won', coalesce(sales.deals, 0),
    'revenue', coalesce(sales.revenue, '[]'::jsonb)
  ) ORDER BY c.name, c.id), '[]'::jsonb)
  FROM me JOIN public.ad_campaigns c ON c.account_id = me.account_id
  LEFT JOIN public.ad_accounts a ON a.id = c.ad_account_id
  LEFT JOIN spend ON spend.campaign_id = c.id
  LEFT JOIN leads ON leads.external_id = c.external_id
  LEFT JOIN sales ON sales.external_id = c.external_id;
$$;

CREATE OR REPLACE FUNCTION public.ai_usage_report(p_days integer) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT account_id, time_zone, today, today - make_interval(days => least(greatest(p_days, 1), 366) - 1) AS first_day
    FROM public.report_scope()
  ), grouped AS MATERIALIZED (
    SELECT (u.created_at AT TIME ZONE me.time_zone)::date AS day, u.mode, u.provider, u.model, count(*) AS calls,
      sum(u.prompt_tokens) AS prompt, sum(u.completion_tokens) AS completion, sum(u.total_tokens) AS tokens
    FROM me JOIN public.ai_usage_log u
      ON u.account_id = me.account_id AND u.created_at >= me.first_day AT TIME ZONE me.time_zone
    GROUP BY 1, 2, 3, 4
  )
  SELECT jsonb_build_object(
    'totals', (SELECT jsonb_build_object('calls', coalesce(sum(calls), 0), 'prompt_tokens', coalesce(sum(prompt), 0),
      'completion_tokens', coalesce(sum(completion), 0), 'total_tokens', coalesce(sum(tokens), 0)) FROM grouped),
    'by_mode', (SELECT jsonb_object_agg(m.mode, jsonb_build_object('calls', coalesce(g.calls, 0), 'tokens', coalesce(g.tokens, 0)))
      FROM unnest(ARRAY['auto_reply', 'draft', 'summary']) AS m(mode)
      LEFT JOIN (SELECT mode, sum(calls) AS calls, sum(tokens) AS tokens FROM grouped GROUP BY 1) g USING (mode)),
    'by_model', (SELECT coalesce(jsonb_agg(to_jsonb(g) ORDER BY tokens DESC, model, provider), '[]'::jsonb) FROM (
      SELECT model, provider, sum(calls) AS calls, sum(tokens) AS tokens FROM grouped GROUP BY 1, 2) g),
    'daily', (SELECT jsonb_agg(jsonb_build_object('date', d.day::date,
        'tokens', coalesce(g.tokens, 0), 'calls', coalesce(g.calls, 0)) ORDER BY d.day)
      FROM me CROSS JOIN LATERAL generate_series(me.first_day, me.today, interval '1 day') AS d(day)
      LEFT JOIN (SELECT day, sum(calls) AS calls, sum(tokens) AS tokens FROM grouped GROUP BY 1) g ON g.day = d.day::date)
  );
$$;

-- ------------------------------------------------------------
-- 2. Reparto: quien tiene menos negocios abiertos; a igualdad, el más antiguo.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.least_loaded_member(p_account_id uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p.id FROM public.profiles p
  LEFT JOIN (
    SELECT d.assigned_to, count(*) AS deals FROM public.deals d
    WHERE d.account_id = p_account_id AND d.status = 'open' AND d.assigned_to IS NOT NULL
    GROUP BY 1
  ) held ON held.assigned_to = p.id
  WHERE p.account_id = p_account_id
  ORDER BY coalesce(held.deals, 0), p.created_at, p.id
  LIMIT 1;
$$;

-- ------------------------------------------------------------
-- 3. Bandeja
-- ------------------------------------------------------------

-- Lo que una pestaña en reposo pregunta cada 15 s. Sin `p_since`, los chats
-- sin leer; con él, los que cambiaron desde entonces. `more` avisa de que no
-- caben y hay que releer la lista. `access` cambia con el rol o los permisos.
CREATE OR REPLACE FUNCTION public.inbox_pulse(p_since timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT p.account_id, p.user_id, p.account_role FROM public.profiles p WHERE p.user_id = (SELECT auth.uid())
  ), counted AS (
    SELECT count(*) AS total,
      count(*) FILTER (WHERE c.unread_count > 0) AS unread,
      count(*) FILTER (WHERE c.assigned_agent_id = (SELECT user_id FROM me)) AS mine,
      count(*) FILTER (WHERE c.assigned_agent_id IS NULL) AS unassigned,
      count(*) FILTER (WHERE c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled AND c.status = 'open') AS ai
    FROM public.conversations c WHERE c.account_id = (SELECT account_id FROM me)
  ), changed AS (
    SELECT c.id, c.unread_count, c.unread_revision, c.updated_at, c.last_inbox_message_id
    FROM public.conversations c
    WHERE c.account_id = (SELECT account_id FROM me)
      AND CASE WHEN p_since IS NULL THEN c.unread_count > 0 ELSE c.updated_at >= p_since END
    ORDER BY c.updated_at DESC, c.id LIMIT 501
  )
  SELECT jsonb_build_object(
    'at', now(),
    'unread', counted.unread,
    'queues', jsonb_build_object('all', counted.total, 'mine', counted.mine, 'unassigned', counted.unassigned,
      'ai', counted.ai, 'team', counted.total - counted.mine - counted.unassigned),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) FROM (SELECT * FROM changed LIMIT 500) r),
    'more', (SELECT count(*) > 500 FROM changed),
    'notifications', (SELECT count(*) FROM public.notifications n
      WHERE n.user_id = (SELECT user_id FROM me) AND n.read_at IS NULL),
    'ringing', (SELECT s.id FROM public.call_sessions s
      WHERE s.account_id = (SELECT account_id FROM me) AND s.status = 'ringing' AND s.expires_at > now()
        AND s.ring_user_ids @> ARRAY[(SELECT user_id FROM me)]
      ORDER BY s.expires_at LIMIT 1),
    'calls', EXISTS (SELECT FROM public.call_sessions s
      WHERE s.account_id = (SELECT account_id FROM me) AND s.expires_at > now() - interval '30 days'
        AND s.ring_user_ids @> ARRAY[(SELECT user_id FROM me)]),
    'access', (SELECT md5(concat_ws('|', me.account_id, me.account_role, (
      SELECT string_agg(granted, ',' ORDER BY granted) FROM public.get_workspace_permissions(me.account_id) AS granted)))
      FROM me)
  ) FROM counted;
$$;

-- Una página de la lista con los mismos filtros que la pantalla. El cursor es
-- la última fila recibida; sin `p_cursor_id`, desde el principio.
-- El plan se calcula con los filtros de cada llamada: de otro modo los que no
-- se usan impedirían aprovechar el índice del orden.
CREATE OR REPLACE FUNCTION public.inbox_page(
  p_status text DEFAULT 'all', p_queue text DEFAULT 'all', p_search text DEFAULT NULL,
  p_tag_ids uuid[] DEFAULT NULL, p_company text DEFAULT NULL, p_unreplied boolean DEFAULT false,
  p_oldest_first boolean DEFAULT false, p_cursor_at timestamptz DEFAULT NULL, p_cursor_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 100
) RETURNS SETOF public.conversations
LANGUAGE plpgsql STABLE ROWS 100 SET search_path = '' SET plan_cache_mode = 'force_custom_plan' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account uuid := (SELECT p.account_id FROM public.profiles p WHERE p.user_id = v_user);
  -- Lo escrito es texto: sus comodines se buscan tal cual.
  v_like text := '%' || regexp_replace(nullif(btrim(p_search), ''), '([\\%_])', '\\\1', 'g') || '%';
  v_limit integer := least(greatest(p_limit, 1), 500);
BEGIN
  IF p_oldest_first THEN
    RETURN QUERY SELECT c.* FROM public.conversations c
    WHERE c.account_id = v_account
      AND (p_cursor_id IS NULL
        OR (p_cursor_at IS NULL AND (c.last_message_at IS NOT NULL OR c.id > p_cursor_id))
        OR (p_cursor_at IS NOT NULL AND (c.last_message_at, c.id) > (p_cursor_at, p_cursor_id)))
      AND (p_status = 'all' OR (p_status = 'unread' AND c.unread_count > 0)
        OR (p_status = 'snoozed' AND c.status = 'pending' AND c.snoozed_until IS NOT NULL) OR c.status = p_status)
      AND (p_queue = 'all' OR (p_queue = 'mine' AND c.assigned_agent_id = v_user)
        OR (p_queue = 'unassigned' AND c.assigned_agent_id IS NULL)
        OR (p_queue = 'team' AND c.assigned_agent_id <> v_user)
        OR (p_queue = 'ai' AND c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled AND c.status = 'open'))
      AND (NOT p_unreplied OR c.last_inbox_sender = 'customer')
      AND (p_tag_ids IS NULL OR c.contact_id IN (SELECT t.contact_id FROM public.contact_tags t WHERE t.tag_id = ANY (p_tag_ids)))
      AND (p_company IS NULL OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND btrim(k.company) = p_company))
      AND (v_like IS NULL OR c.last_message_text ILIKE v_like OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND (k.name ILIKE v_like OR k.phone ILIKE v_like)))
    ORDER BY c.last_message_at NULLS FIRST, c.id LIMIT v_limit;
  ELSE
    RETURN QUERY SELECT c.* FROM public.conversations c
    WHERE c.account_id = v_account
      AND (p_cursor_id IS NULL
        OR (p_cursor_at IS NULL AND c.last_message_at IS NULL AND c.id < p_cursor_id)
        OR (p_cursor_at IS NOT NULL AND (c.last_message_at IS NULL OR (c.last_message_at, c.id) < (p_cursor_at, p_cursor_id))))
      AND (p_status = 'all' OR (p_status = 'unread' AND c.unread_count > 0)
        OR (p_status = 'snoozed' AND c.status = 'pending' AND c.snoozed_until IS NOT NULL) OR c.status = p_status)
      AND (p_queue = 'all' OR (p_queue = 'mine' AND c.assigned_agent_id = v_user)
        OR (p_queue = 'unassigned' AND c.assigned_agent_id IS NULL)
        OR (p_queue = 'team' AND c.assigned_agent_id <> v_user)
        OR (p_queue = 'ai' AND c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled AND c.status = 'open'))
      AND (NOT p_unreplied OR c.last_inbox_sender = 'customer')
      AND (p_tag_ids IS NULL OR c.contact_id IN (SELECT t.contact_id FROM public.contact_tags t WHERE t.tag_id = ANY (p_tag_ids)))
      AND (p_company IS NULL OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND btrim(k.company) = p_company))
      AND (v_like IS NULL OR c.last_message_text ILIKE v_like OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND (k.name ILIKE v_like OR k.phone ILIKE v_like)))
    ORDER BY c.last_message_at DESC NULLS LAST, c.id DESC LIMIT v_limit;
  END IF;
END;
$$;

-- Chats que cambiaron, o cuyo contacto o etiquetas nuevas cambiaron.
CREATE OR REPLACE FUNCTION public.inbox_changed(p_since timestamptz) RETURNS SETOF public.conversations
LANGUAGE sql STABLE ROWS 50 SET search_path = '' AS $$
  WITH me AS MATERIALIZED (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid()))
  SELECT c.* FROM public.conversations c
  WHERE c.account_id = (SELECT account_id FROM me) AND (
    c.updated_at >= p_since
    OR c.contact_id IN (SELECT k.id FROM public.contacts k
      WHERE k.account_id = (SELECT account_id FROM me) AND k.updated_at >= p_since)
    OR c.contact_id IN (SELECT t.contact_id FROM public.contact_tags t WHERE t.created_at >= p_since))
  ORDER BY c.updated_at DESC, c.id
  LIMIT 500;
$$;

-- Empresas de los contactos que tienen chat, para el filtro.
CREATE OR REPLACE FUNCTION public.inbox_companies() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(company ORDER BY company), '[]'::jsonb) FROM (
    SELECT DISTINCT btrim(k.company) AS company
    FROM public.contacts k JOIN public.conversations c ON c.contact_id = k.id
    WHERE k.account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid()))
      AND btrim(k.company) <> ''
    ORDER BY 1 LIMIT 1000
  ) named;
$$;

-- Etapa del negocio más reciente de cada contacto: { contacto: etapa }.
CREATE OR REPLACE FUNCTION public.contact_stages(p_contact_ids uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_object_agg(latest.contact_id, s.name), '{}'::jsonb) FROM (
    SELECT DISTINCT ON (d.contact_id) d.contact_id, d.stage_id
    FROM public.deals d
    WHERE d.account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid()))
      AND d.contact_id = ANY (p_contact_ids)
    ORDER BY d.contact_id, d.updated_at DESC, d.id
  ) latest JOIN public.pipeline_stages s ON s.id = latest.stage_id;
$$;

-- ------------------------------------------------------------
-- 4. Permisos de ejecución
-- ------------------------------------------------------------

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'report_scope()', 'currency_code(text)', 'dashboard_metrics()', 'dashboard_message_series(integer)',
    'dashboard_open_deals()', 'dashboard_response_time()', 'pipeline_summary(uuid)', 'pipeline_board(uuid, uuid, integer)',
    'campaign_report(timestamptz, timestamptz)', 'ai_usage_report(integer)', 'least_loaded_member(uuid)',
    'inbox_pulse(timestamptz)',
    'inbox_page(text, text, text, uuid[], text, boolean, boolean, timestamptz, uuid, integer)',
    'inbox_changed(timestamptz)', 'inbox_companies()', 'contact_stages(uuid[])'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;

-- La usan las automatizaciones, desde el servidor.
REVOKE EXECUTE ON FUNCTION public.least_loaded_member(uuid) FROM authenticated;

INSERT INTO public.schema_release (version, bundle)
VALUES ('084', 'supabase/migrations/084_reports_and_inbox.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
