WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY automation_id, contact_id, parked_step_id
           ORDER BY created_at DESC, id DESC
         ) AS newest_first
  FROM automation_pending_executions
  WHERE status = 'pending'
    AND contact_id IS NOT NULL
    AND parked_step_id IS NOT NULL
),
retired AS (
  UPDATE automation_pending_executions p
  SET status = 'superseded'
  FROM ranked
  WHERE p.id = ranked.id
    AND ranked.newest_first > 1
  RETURNING p.log_id
)
UPDATE automation_logs
SET error_message = 'superseded by a newer run of this automation for the same contact'
WHERE id IN (SELECT log_id FROM retired WHERE log_id IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS uq_automation_pending_wait_per_contact_step
  ON automation_pending_executions (automation_id, contact_id, parked_step_id)
  WHERE status = 'pending';
