CREATE OR REPLACE FUNCTION public.automation_steps_check_parent()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_automation UUID;
  v_cursor UUID;
  v_steps INTEGER := 0;
BEGIN
  IF NEW.parent_step_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.parent_step_id = NEW.id THEN
    RAISE EXCEPTION 'automation step % cannot be its own parent', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT automation_id INTO v_parent_automation
  FROM automation_steps
  WHERE id = NEW.parent_step_id;

  IF v_parent_automation IS NULL THEN
    RAISE EXCEPTION 'parent step % does not exist', NEW.parent_step_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF v_parent_automation <> NEW.automation_id THEN
    RAISE EXCEPTION 'parent step % belongs to a different automation', NEW.parent_step_id
      USING ERRCODE = 'check_violation';
  END IF;

  v_cursor := NEW.parent_step_id;
  WHILE v_cursor IS NOT NULL LOOP
    IF v_cursor = NEW.id THEN
      RAISE EXCEPTION 'automation step % would create a parent cycle', NEW.id
        USING ERRCODE = 'check_violation';
    END IF;
    v_steps := v_steps + 1;
    IF v_steps > 10000 THEN
      RAISE EXCEPTION 'automation step parent chain is too deep'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT parent_step_id INTO v_cursor
    FROM automation_steps
    WHERE id = v_cursor;
  END LOOP;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.automation_steps_check_parent() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS automation_steps_check_parent ON public.automation_steps;
CREATE TRIGGER automation_steps_check_parent
  BEFORE INSERT OR UPDATE ON public.automation_steps
  FOR EACH ROW
  EXECUTE FUNCTION public.automation_steps_check_parent();

CREATE OR REPLACE FUNCTION public.claimable_automation_executions(
  p_now TIMESTAMPTZ,
  p_total_limit INTEGER,
  p_per_account_limit INTEGER
)
RETURNS SETOF automation_pending_executions
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH ranked AS (
    SELECT id,
      ROW_NUMBER() OVER (PARTITION BY account_id ORDER BY run_at, id) AS rn
    FROM automation_pending_executions
    WHERE status = 'pending'
      AND run_at <= p_now
  )
  SELECT pe.*
  FROM automation_pending_executions pe
  JOIN ranked r ON r.id = pe.id
  WHERE r.rn <= GREATEST(p_per_account_limit, 1)
  ORDER BY r.rn, pe.run_at, pe.id
  LIMIT GREATEST(p_total_limit, 0);
$$;

REVOKE ALL ON FUNCTION public.claimable_automation_executions(TIMESTAMPTZ, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claimable_automation_executions(TIMESTAMPTZ, INTEGER, INTEGER) TO service_role;
