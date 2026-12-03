-- ============================================================
-- AG LABS 9017 — one parked run per contact at a time wait
-- ============================================================
-- When a contact starts the same automation again before a `wait` ends,
-- the newest run wins: the older one is marked 'superseded' so the steps
-- after the wait are sent once. Retiring the old run and parking the new
-- one happen in one transaction, so a failed insert keeps the old run
-- scheduled, and runs for the same account, automation, contact and step
-- are serialized by an advisory lock, so two triggers processed together
-- still leave a single pending run.
-- Returns the log ids of the superseded runs (the engine notes why they
-- stopped).
-- ============================================================

CREATE OR REPLACE FUNCTION aglabs_park_time_wait(
  p_account_id UUID,
  p_automation_id UUID,
  p_user_id UUID,
  p_contact_id UUID,
  p_log_id UUID,
  p_parent_step_id UUID,
  p_branch TEXT,
  p_next_step_position INTEGER,
  p_parked_step_id UUID,
  p_context JSONB,
  p_run_at TIMESTAMPTZ
) RETURNS UUID[]
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_logs UUID[] := '{}';
BEGIN
  IF p_contact_id IS NOT NULL AND p_parked_step_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(
      concat_ws(':', 'aglabs_time_wait', p_account_id, p_automation_id, p_contact_id, p_parked_step_id), 0));

    WITH retired AS (
      UPDATE automation_pending_executions
         SET status = 'superseded'
       WHERE account_id = p_account_id
         AND automation_id = p_automation_id
         AND contact_id = p_contact_id
         AND parked_step_id = p_parked_step_id
         AND status = 'pending'
      RETURNING log_id
    )
    SELECT coalesce(array_agg(log_id) FILTER (WHERE log_id IS NOT NULL), '{}')
      INTO v_logs
      FROM retired;
  END IF;

  INSERT INTO automation_pending_executions (
    automation_id, account_id, user_id, contact_id, log_id, parent_step_id,
    branch, next_step_position, parked_step_id, context, run_at, status
  ) VALUES (
    p_automation_id, p_account_id, p_user_id, p_contact_id, p_log_id, p_parent_step_id,
    p_branch, p_next_step_position, p_parked_step_id, coalesce(p_context, '{}'::jsonb), p_run_at, 'pending'
  );

  RETURN v_logs;
END;
$$;

-- Server-side only, like the table it writes (service role).
REVOKE ALL ON FUNCTION aglabs_park_time_wait(UUID, UUID, UUID, UUID, UUID, UUID, TEXT, INTEGER, UUID, JSONB, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aglabs_park_time_wait(UUID, UUID, UUID, UUID, UUID, UUID, TEXT, INTEGER, UUID, JSONB, TIMESTAMPTZ)
  TO service_role;
