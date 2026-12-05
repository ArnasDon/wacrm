-- ============================================================
-- 067: shared rate-limit counters.
--
-- src/lib/rate-limit.ts used to count requests in a Map inside one
-- Node process. On Vercel every request can land on a different
-- function instance, so each instance kept its own count and the limits
-- (promo-code guessing, invitation peeks, AI spend, sends) were never
-- really enforced. The counters now live here, shared by every
-- instance; the app falls back to the in-process Map only when this
-- function cannot be reached.
--
-- Fixed window, same semantics as before: the first hit in a window
-- sets reset_at = now + window; later hits increment until reset_at
-- passes, then the window starts over.
--
-- UNLOGGED: counters are throwaway (a crash just resets them) and
-- skipping the WAL keeps each hit cheap. Service role only.
-- Safe to run more than once.
-- ============================================================

CREATE UNLOGGED TABLE IF NOT EXISTS public.rate_limits (
  key       text PRIMARY KEY,
  count     integer NOT NULL,
  reset_at  timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_reset_at ON public.rate_limits (reset_at);

ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
-- No policies: only the service role (which bypasses RLS) touches it.

CREATE OR REPLACE FUNCTION public.rate_limit_hit(
  p_key text,
  p_limit integer,
  p_window_ms integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now   timestamptz := clock_timestamp();
  v_count integer;
  v_reset timestamptz;
BEGIN
  IF p_key IS NULL OR length(p_key) = 0 OR length(p_key) > 512
     OR p_limit IS NULL OR p_limit < 1
     OR p_window_ms IS NULL OR p_window_ms < 1 THEN
    RAISE EXCEPTION 'rate_limit_hit: invalid arguments';
  END IF;

  INSERT INTO public.rate_limits AS rl (key, count, reset_at)
  VALUES (p_key, 1, v_now + make_interval(secs => p_window_ms / 1000.0))
  ON CONFLICT (key) DO UPDATE SET
    count    = CASE WHEN rl.reset_at <= v_now THEN 1 ELSE rl.count + 1 END,
    reset_at = CASE WHEN rl.reset_at <= v_now THEN EXCLUDED.reset_at ELSE rl.reset_at END
  RETURNING rl.count, rl.reset_at INTO v_count, v_reset;

  -- Opportunistic cleanup (about 1 call in 500) so the table never grows
  -- without bound; no cron needed.
  IF random() < 0.002 THEN
    DELETE FROM public.rate_limits WHERE reset_at < v_now - interval '1 hour';
  END IF;

  RETURN jsonb_build_object(
    'allowed',   v_count <= p_limit,
    'remaining', greatest(p_limit - v_count, 0),
    'reset_ms',  floor(extract(epoch FROM v_reset) * 1000)
  );
END;
$$;

REVOKE ALL ON TABLE public.rate_limits FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rate_limit_hit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_hit(text, integer, integer) TO service_role;
