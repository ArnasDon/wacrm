DO $$
DECLARE
  t regclass;
  priv text;
BEGIN
  FOR t IN
    SELECT c.oid::regclass
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = t) THEN
      RAISE EXCEPTION '% has RLS disabled, so the grants in 064 would expose it', t;
    END IF;

    IF has_table_privilege('anon', t, 'SELECT') THEN
      RAISE EXCEPTION 'anon can read %', t;
    END IF;

    FOREACH priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
      IF NOT has_table_privilege('service_role', t, priv) THEN
        RAISE EXCEPTION 'service_role lacks % on %', priv, t;
      END IF;
    END LOOP;

    IF t = 'public.pending_message_statuses'::regclass THEN
      IF has_table_privilege('authenticated', t, 'SELECT') THEN
        RAISE EXCEPTION 'authenticated can read pending_message_statuses';
      END IF;
      CONTINUE;
    END IF;

    FOREACH priv IN ARRAY ARRAY['SELECT', 'INSERT', 'DELETE'] LOOP
      IF NOT has_table_privilege('authenticated', t, priv) THEN
        RAISE EXCEPTION 'authenticated lacks % on %', priv, t;
      END IF;
    END LOOP;

    IF t = 'public.notifications'::regclass THEN
      IF has_table_privilege('authenticated', t, 'UPDATE') THEN
        RAISE EXCEPTION 'authenticated can update every notifications column';
      END IF;
      IF NOT has_column_privilege('authenticated', t, 'read_at', 'UPDATE') THEN
        RAISE EXCEPTION 'authenticated cannot update notifications.read_at';
      END IF;
    ELSIF NOT has_table_privilege('authenticated', t, 'UPDATE') THEN
      RAISE EXCEPTION 'authenticated lacks UPDATE on %', t;
    END IF;
  END LOOP;
END
$$;

CREATE TABLE public.ci_grants_probe (id integer);

DO $$
BEGIN
  IF NOT has_table_privilege('authenticated', 'public.ci_grants_probe', 'SELECT') THEN
    RAISE EXCEPTION 'tables created after 064 are not granted to authenticated';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.ci_grants_probe', 'INSERT') THEN
    RAISE EXCEPTION 'tables created after 064 are not granted to service_role';
  END IF;
  RAISE NOTICE 'new-project grant check passed';
END
$$;

ROLLBACK;
