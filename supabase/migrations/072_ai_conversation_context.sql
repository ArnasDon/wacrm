-- ============================================================
-- Rolling conversation summaries + richer AI usage breakdown.
--
-- Summaries live on conversations (same tenant row) so ON DELETE CASCADE
-- removes them with the thread. Message deletes clear the summary so it
-- can be rebuilt from remaining history.
-- ============================================================

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS ai_context_summary text,
  ADD COLUMN IF NOT EXISTS ai_context_summary_through timestamptz;

COMMENT ON COLUMN conversations.ai_context_summary IS
  'Extractive rolling summary of older turns outside the AI context window. Conversation data only — not verified business facts.';
COMMENT ON COLUMN conversations.ai_context_summary_through IS
  'created_at of the newest message included in ai_context_summary.';

-- Clear summary when any message in the thread is deleted so it cannot
-- reference missing turns. Rebuild happens lazily on the next AI turn.
CREATE OR REPLACE FUNCTION public.clear_ai_context_summary_on_message_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE conversations
  SET
    ai_context_summary = NULL,
    ai_context_summary_through = NULL
  WHERE id = OLD.conversation_id
    AND (
      ai_context_summary IS NOT NULL
      OR ai_context_summary_through IS NOT NULL
    );
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_clear_ai_context_summary_on_message_delete ON messages;
CREATE TRIGGER trg_clear_ai_context_summary_on_message_delete
  AFTER DELETE ON messages
  FOR EACH ROW
  EXECUTE FUNCTION public.clear_ai_context_summary_on_message_delete();

-- Usage log: optional estimated component tokens + latency + operation.
ALTER TABLE ai_usage_log
  ADD COLUMN IF NOT EXISTS est_history_tokens integer,
  ADD COLUMN IF NOT EXISTS est_knowledge_tokens integer,
  ADD COLUMN IF NOT EXISTS est_system_tokens integer,
  ADD COLUMN IF NOT EXISTS est_summary_tokens integer,
  ADD COLUMN IF NOT EXISTS latency_ms integer,
  ADD COLUMN IF NOT EXISTS operation text;

-- Expand mode to allow summarization / rewrite logging without breaking
-- existing auto_reply | draft rows.
ALTER TABLE ai_usage_log
  DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;

ALTER TABLE ai_usage_log
  ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'summarize', 'query_rewrite'));

-- Backfill operation from mode for older rows.
UPDATE ai_usage_log
SET operation = mode
WHERE operation IS NULL;
