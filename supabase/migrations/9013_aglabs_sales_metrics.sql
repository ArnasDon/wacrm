-- AG LABS: aggregate briefing totals across all visible deals, independently
-- of the limited candidate lists used by the assistant.
CREATE OR REPLACE FUNCTION public.aglabs_sales_metrics(
  p_account_id uuid,
  p_window_start timestamptz,
  p_stalled_before timestamptz
) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH relevant_deals AS (
    SELECT d.stage_id, d.status, d.value, d.created_at,
           coalesce(d.closed_at, d.updated_at) AS closed_at,
           d.status = 'open' AND d.updated_at <= p_stalled_before AS stalled
    FROM public.deals d
    WHERE d.account_id = p_account_id
      AND (
        d.status = 'open'
        OR (d.status IN ('won', 'lost') AND coalesce(d.closed_at, d.updated_at) >= p_window_start)
      )
  ), totals AS (
    SELECT count(*) FILTER (WHERE status = 'open') AS open_deals,
           coalesce(sum(value) FILTER (WHERE status = 'open'), 0) AS open_value,
           count(*) FILTER (WHERE status = 'won') AS won,
           coalesce(sum(value) FILTER (WHERE status = 'won'), 0) AS won_value,
           count(*) FILTER (WHERE status = 'lost') AS lost,
           count(*) FILTER (WHERE stalled) AS stalled_count,
           round(avg(extract(epoch FROM (closed_at - created_at)) / 86400)
             FILTER (WHERE status = 'won' AND closed_at >= created_at)) AS avg_days_to_win
    FROM relevant_deals
  ), bottleneck AS (
    SELECT s.name AS stage, count(*) AS deals
    FROM relevant_deals d
    JOIN public.pipeline_stages s ON s.id = d.stage_id
    WHERE d.stalled
    GROUP BY s.name
    ORDER BY deals DESC, stage
    LIMIT 1
  ), lost_at AS (
    SELECT s.name AS stage, count(*) AS deals
    FROM relevant_deals d
    JOIN public.pipeline_stages s ON s.id = d.stage_id
    WHERE d.status = 'lost'
    GROUP BY s.name
    ORDER BY deals DESC, stage
    LIMIT 3
  )
  SELECT jsonb_build_object(
    'awaitingReply', (
      SELECT count(*) FROM public.conversations c
      WHERE c.account_id = p_account_id AND c.status <> 'closed'
        AND c.last_inbound_at IS NOT NULL
        AND (c.last_reply_at IS NULL OR c.last_reply_at < c.last_inbound_at)
    ),
    'stalledCount', t.stalled_count,
    'stats', jsonb_build_object(
      'openDeals', t.open_deals,
      'openValue', t.open_value,
      'won', t.won,
      'wonValue', t.won_value,
      'lost', t.lost,
      'winRate', round(100.0 * t.won / nullif(t.won + t.lost, 0)),
      'avgDaysToWin', t.avg_days_to_win,
      'currency', (SELECT a.default_currency FROM public.accounts a WHERE a.id = p_account_id),
      'bottleneck', (SELECT to_jsonb(b) FROM bottleneck b),
      'lostAt', coalesce((SELECT jsonb_agg(l ORDER BY l.deals DESC, l.stage) FROM lost_at l), '[]'::jsonb)
    )
  )
  FROM totals t;
$$;

REVOKE ALL ON FUNCTION public.aglabs_sales_metrics(uuid, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aglabs_sales_metrics(uuid, timestamptz, timestamptz) TO authenticated, service_role;

CREATE INDEX IF NOT EXISTS idx_deals_account_stalled_priority
  ON public.deals (account_id, value DESC, updated_at, id) WHERE status = 'open';
