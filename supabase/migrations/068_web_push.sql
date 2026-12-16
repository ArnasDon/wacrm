CREATE TABLE public.web_push_subscriptions (
  endpoint text PRIMARY KEY CHECK (length(endpoint) <= 2048),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX web_push_subscriptions_account_user
  ON public.web_push_subscriptions(account_id, user_id);

ALTER TABLE public.web_push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.web_push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.web_push_subscriptions TO service_role;

CREATE FUNCTION public.register_web_push(
  p_account_id uuid, p_user_id uuid, p_endpoint text, p_p256dh text, p_auth text
) RETURNS boolean
LANGUAGE sql
SET search_path = ''
AS $$
  WITH saved AS (
    INSERT INTO public.web_push_subscriptions (account_id, user_id, endpoint, p256dh, auth)
    SELECT p_account_id, p_user_id, p_endpoint, p_p256dh, p_auth
    WHERE EXISTS (SELECT 1 FROM public.profiles WHERE account_id = p_account_id AND user_id = p_user_id)
    ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, updated_at = now()
    WHERE web_push_subscriptions.account_id = EXCLUDED.account_id
      AND web_push_subscriptions.user_id = EXCLUDED.user_id
    RETURNING true
  )
  SELECT EXISTS (SELECT 1 FROM saved);
$$;

REVOKE ALL ON FUNCTION public.register_web_push(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_web_push(uuid, uuid, text, text, text) TO service_role;

CREATE FUNCTION public.web_push_recipients(p_account_id uuid, p_user_ids uuid[], p_kind text)
RETURNS TABLE(endpoint text, p256dh text, auth text)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT s.endpoint, s.p256dh, s.auth FROM public.web_push_subscriptions s
  WHERE s.account_id = p_account_id
    AND (p_user_ids IS NULL OR s.user_id = ANY(p_user_ids))
    AND CASE
      WHEN p_kind = 'call' THEN public.account_user_has_permission(s.account_id, s.user_id, 'calls.control')
      WHEN p_kind IN ('message', 'transfer') THEN public.account_user_has_permission(s.account_id, s.user_id, 'conversations.read')
      ELSE false
    END;
$$;

REVOKE ALL ON FUNCTION public.web_push_recipients(uuid, uuid[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_push_recipients(uuid, uuid[], text) TO service_role;
