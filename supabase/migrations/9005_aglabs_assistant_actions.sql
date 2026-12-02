-- ============================================================
-- AG LABS 9005 — assistant actions applied from the chat (#38)
-- ============================================================
-- Each card the assistant proposes carries a stable id. Applying it
-- claims that id here first, so a repeat (lost response, reopened tab,
-- two tabs) returns the item already created instead of creating it
-- again. Rows are written only by the server (service role).
--
--   status   'running' while the item is being created, then 'done'
--   href     where the created item can be reviewed
-- A log of chat actions, not business data: it goes with the account.
-- ============================================================

CREATE TABLE IF NOT EXISTS aglabs_assistant_actions (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('quick_reply', 'automation')),
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done')),
  href TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS aglabs_assistant_actions_account_idx
  ON aglabs_assistant_actions (account_id);
CREATE INDEX IF NOT EXISTS aglabs_assistant_actions_user_idx
  ON aglabs_assistant_actions (user_id);

ALTER TABLE aglabs_assistant_actions ENABLE ROW LEVEL SECURITY;
-- No policies: only the service role reads and writes.
REVOKE ALL ON aglabs_assistant_actions FROM anon, authenticated;
GRANT ALL ON aglabs_assistant_actions TO service_role;
