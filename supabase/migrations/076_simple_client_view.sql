-- Preserve the existing view for every account already present.
ALTER TABLE accounts ADD COLUMN interface_mode text NOT NULL DEFAULT 'full'
  CHECK (interface_mode IN ('simple','full'));
ALTER TABLE accounts ALTER COLUMN interface_mode SET DEFAULT 'simple';

-- Account-scoped, local-time metrics for the simple dashboard only.
CREATE OR REPLACE FUNCTION public.simple_dashboard_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE a uuid; tz text; today date; start_at timestamptz; end_at timestamptz;
BEGIN
  SELECT account_id INTO a FROM profiles WHERE user_id=auth.uid();
  IF a IS NULL OR NOT is_account_member(a) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501';
  END IF;
  SELECT timezone INTO tz FROM handoff_settings WHERE account_id=a;
  tz := COALESCE(tz,'UTC');
  today := (now() AT TIME ZONE tz)::date;
  start_at := (today - 6)::timestamp AT TIME ZONE tz;
  end_at := (today + 1)::timestamp AT TIME ZONE tz;
  RETURN jsonb_build_object(
    'timezone',tz,
    'waiting', (SELECT count(*) FROM conversations c WHERE c.account_id=a AND c.status <> 'closed'
      AND c.last_inbound_at IS NOT NULL AND (c.last_reply_at IS NULL OR c.last_reply_at<c.last_inbound_at)),
    'oldestWaitingSince', (SELECT min(COALESCE((SELECT min(m.created_at) FROM messages m
      WHERE m.conversation_id=c.id AND m.sender_type='customer'
      AND m.created_at>COALESCE(c.last_reply_at,'-infinity'::timestamptz)),c.last_inbound_at))
      FROM conversations c WHERE c.account_id=a AND c.status <> 'closed' AND c.last_inbound_at IS NOT NULL
      AND (c.last_reply_at IS NULL OR c.last_reply_at<c.last_inbound_at)),
    'handoffs', (SELECT count(*) FROM conversations c WHERE c.account_id=a
      AND c.handoff_pending AND c.assigned_agent_id IS NULL),
    'todayMessages', (SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE c.account_id=a AND m.created_at >= today::timestamp AT TIME ZONE tz
      AND m.created_at<end_at AND COALESCE(m.status,'')<>'failed'),
    'todayBot', (SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE c.account_id=a AND m.created_at >= today::timestamp AT TIME ZONE tz
      AND m.created_at<end_at AND m.ai_generated AND COALESCE(m.status,'')<>'failed'),
    'days', (SELECT jsonb_agg(jsonb_build_object('day',d::date,'messages',COALESCE(s.n,0),
      'bot',COALESCE(s.bot,0)) ORDER BY d) FROM generate_series(today-6,today,interval '1 day') d
      LEFT JOIN (SELECT (m.created_at AT TIME ZONE tz)::date AS day,count(*) AS n,
        count(*) FILTER (WHERE m.ai_generated) AS bot FROM messages m JOIN conversations c ON c.id=m.conversation_id
        WHERE c.account_id=a AND m.created_at>=start_at AND m.created_at<end_at AND COALESCE(m.status,'')<>'failed'
        GROUP BY 1) s ON s.day=d::date),
    'hours', (SELECT jsonb_agg(COALESCE(s.n,0) ORDER BY h) FROM generate_series(0,23) h
      LEFT JOIN (SELECT extract(hour FROM m.created_at AT TIME ZONE tz)::int AS hour,count(*) AS n
        FROM messages m JOIN conversations c ON c.id=m.conversation_id
        WHERE c.account_id=a AND m.created_at>=start_at AND m.created_at<end_at
        AND m.sender_type='customer' GROUP BY 1) s ON s.hour=h)
  );
END $$;
REVOKE ALL ON FUNCTION public.simple_dashboard_overview() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.simple_dashboard_overview() TO authenticated;

-- Publish account updates so all signed-in members see a mode change immediately.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') AND NOT EXISTS
    (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='accounts')
  THEN ALTER PUBLICATION supabase_realtime ADD TABLE public.accounts; END IF;
END $$;
