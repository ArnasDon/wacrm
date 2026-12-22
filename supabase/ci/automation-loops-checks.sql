BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('c0000000-0000-4000-8000-000000000041', 'loops-owner@ci.test'),
  ('c0000000-0000-4000-8000-000000000042', 'loops-other@ci.test');

SELECT set_config('ci.acct_a',
  (SELECT account_id::TEXT FROM public.profiles WHERE user_id = 'c0000000-0000-4000-8000-000000000041'), true);
SELECT set_config('ci.acct_b',
  (SELECT account_id::TEXT FROM public.profiles WHERE user_id = 'c0000000-0000-4000-8000-000000000042'), true);

INSERT INTO public.automations (id, account_id, user_id, name, trigger_type, is_active) VALUES
  ('a1000000-0000-4000-8000-000000000001', current_setting('ci.acct_a')::UUID, 'c0000000-0000-4000-8000-000000000041', 'A1', 'new_message_received', true),
  ('a1000000-0000-4000-8000-000000000002', current_setting('ci.acct_a')::UUID, 'c0000000-0000-4000-8000-000000000041', 'A2', 'new_message_received', true);

INSERT INTO public.automation_steps (id, automation_id, step_type, position, parent_step_id) VALUES
  ('5cee0000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'condition', 0, NULL),
  ('5cee0000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'condition', 1, NULL),
  ('5cee0000-0000-4000-8000-000000000009', 'a1000000-0000-4000-8000-000000000002', 'condition', 0, NULL);

DO $$
BEGIN
  BEGIN
    UPDATE public.automation_steps SET parent_step_id = id
    WHERE id = '5cee0000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'a step was allowed to be its own parent';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$$;

DO $$
BEGIN
  BEGIN
    UPDATE public.automation_steps
    SET parent_step_id = '5cee0000-0000-4000-8000-000000000009', branch = 'yes'
    WHERE id = '5cee0000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'a step was allowed a parent in a different automation';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$$;

UPDATE public.automation_steps
SET parent_step_id = '5cee0000-0000-4000-8000-000000000001', branch = 'yes'
WHERE id = '5cee0000-0000-4000-8000-000000000002';

DO $$
BEGIN
  BEGIN
    UPDATE public.automation_steps
    SET parent_step_id = '5cee0000-0000-4000-8000-000000000002', branch = 'yes'
    WHERE id = '5cee0000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'a parent cycle between two steps was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$$;

INSERT INTO public.automation_pending_executions
  (automation_id, account_id, user_id, next_step_position, run_at, status)
SELECT
  'a1000000-0000-4000-8000-000000000001',
  current_setting('ci.acct_a')::UUID,
  'c0000000-0000-4000-8000-000000000041',
  0,
  now() - interval '1 hour' + make_interval(secs => g),
  'pending'
FROM generate_series(1, 60) g;

INSERT INTO public.automation_pending_executions
  (automation_id, account_id, user_id, next_step_position, run_at, status)
SELECT
  'a1000000-0000-4000-8000-000000000002',
  current_setting('ci.acct_b')::UUID,
  'c0000000-0000-4000-8000-000000000042',
  0,
  now() - interval '30 minutes',
  'pending'
FROM generate_series(1, 3) g;

DO $$
DECLARE
  v_a INTEGER;
  v_b INTEGER;
BEGIN
  SELECT
    count(*) FILTER (WHERE account_id = current_setting('ci.acct_a')::UUID),
    count(*) FILTER (WHERE account_id = current_setting('ci.acct_b')::UUID)
  INTO v_a, v_b
  FROM public.claimable_automation_executions(now(), 50, 10);

  IF v_a > 10 THEN
    RAISE EXCEPTION 'one account took % pending rows, over the per-account cap of 10', v_a;
  END IF;
  IF v_b <> 3 THEN
    RAISE EXCEPTION 'the second account was starved: expected its 3 due rows, got %', v_b;
  END IF;

  SELECT
    count(*) FILTER (WHERE account_id = current_setting('ci.acct_a')::UUID),
    count(*) FILTER (WHERE account_id = current_setting('ci.acct_b')::UUID)
  INTO v_a, v_b
  FROM public.claimable_automation_executions(now(), 50, 50);

  IF v_a <> 47 OR v_b <> 3 THEN
    RAISE EXCEPTION 'accounts must take turns and fill the run: expected 47 and 3 rows, got % and %', v_a, v_b;
  END IF;
END
$$;

ROLLBACK;
