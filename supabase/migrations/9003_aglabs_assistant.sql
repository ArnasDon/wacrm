-- ============================================================
-- AG LABS 9003 — the account's assistant (Modo Assistente)
-- ============================================================
-- One row per account: how the internal assistant looks and what the
-- business told it during onboarding. The assistant talks to the team,
-- not to customers; customer-facing AI stays in ai_configs (upstream).
--
--   name / shape / eyes / color   look chosen by the account (#35)
--   business_summary              "what the company does", onboarding
--   goals                         what the business wants from AI in
--                                 customer service, onboarding step 4
--   onboarding_completed_at       null = show the onboarding (#36)
-- Members read it; admins and owners change it.
-- ============================================================

CREATE TABLE IF NOT EXISTS aglabs_assistant (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'Tom'
    CHECK (char_length(btrim(name)) BETWEEN 1 AND 24),
  shape TEXT NOT NULL DEFAULT 'squircle'
    CHECK (shape IN ('squircle', 'circle', 'capsule', 'hexagon', 'triangle',
                     'diamond', 'pentagon', 'star', 'drop', 'cloud', 'ghost')),
  eyes TEXT NOT NULL DEFAULT 'oval'
    CHECK (eyes IN ('oval', 'round', 'happy', 'sleepy', 'wide')),
  color TEXT NOT NULL DEFAULT '#2F6FED'
    CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  business_summary TEXT CHECK (char_length(business_summary) <= 1000),
  goals TEXT[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(goals) <= 10),
  onboarding_completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE aglabs_assistant ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS aglabs_assistant_select ON aglabs_assistant;
DROP POLICY IF EXISTS aglabs_assistant_insert ON aglabs_assistant;
DROP POLICY IF EXISTS aglabs_assistant_update ON aglabs_assistant;

CREATE POLICY aglabs_assistant_select ON aglabs_assistant FOR SELECT
  TO authenticated
  USING (is_account_member(account_id));
CREATE POLICY aglabs_assistant_insert ON aglabs_assistant FOR INSERT
  TO authenticated
  WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY aglabs_assistant_update ON aglabs_assistant FOR UPDATE
  TO authenticated
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

CREATE OR REPLACE FUNCTION aglabs_assistant_touch()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS aglabs_assistant_touch ON aglabs_assistant;
CREATE TRIGGER aglabs_assistant_touch
  BEFORE UPDATE ON aglabs_assistant
  FOR EACH ROW EXECUTE FUNCTION aglabs_assistant_touch();

GRANT SELECT, INSERT, UPDATE ON aglabs_assistant TO authenticated;
GRANT ALL ON aglabs_assistant TO service_role;
