-- ============================================================
-- AG LABS 9010 — speech bubble, fewer faces, onboarding progress, BRL
-- ============================================================
-- 1. Avatar: the speech bubble joins the shapes. Four faces that were
--    near twins of others are no longer offered: they became the hover
--    pose of their twin, and accounts using one move to it.
-- 2. Onboarding: which steps the admin went through (the WhatsApp and
--    AI steps are read from their own tables; this keeps the rest). The
--    "what should the AI do" step is gone: everything is on, so the old
--    "only organise" answer is dropped.
-- 3. Currency: BRL is the default for new accounts and deals. Accounts
--    still on the old USD default move to BRL unless they already hold
--    deals in another currency (one currency per account, no FX).
-- ============================================================

ALTER TABLE aglabs_assistant DROP CONSTRAINT IF EXISTS aglabs_assistant_shape_check;
ALTER TABLE aglabs_assistant DROP CONSTRAINT IF EXISTS aglabs_assistant_eyes_check;

UPDATE aglabs_assistant
SET eyes = CASE eyes
    WHEN 'neutral' THEN 'oval'
    WHEN 'proud' THEN 'happy'
    WHEN 'angry' THEN 'laugh'
    WHEN 'scared' THEN 'wide'
  END
WHERE eyes IN ('neutral', 'proud', 'angry', 'scared');

ALTER TABLE aglabs_assistant
  ADD CONSTRAINT aglabs_assistant_shape_check CHECK (
    shape IN ('squircle', 'bubble', 'circle', 'pebble', 'capsule', 'triangle', 'hexagon', 'cloud',
              'square', 'diamond', 'pentagon', 'ghost', 'jellyfish', 'octopus')
  );

ALTER TABLE aglabs_assistant
  ADD CONSTRAINT aglabs_assistant_eyes_check CHECK (
    eyes IN ('oval', 'round', 'wide', 'happy', 'laugh', 'sad', 'suspicious', 'confused',
             'curious', 'shy', 'bored', 'sleepy')
  );

ALTER TABLE aglabs_assistant
  ADD COLUMN IF NOT EXISTS onboarding_done TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE aglabs_assistant DROP CONSTRAINT IF EXISTS aglabs_assistant_onboarding_done_check;
ALTER TABLE aglabs_assistant
  ADD CONSTRAINT aglabs_assistant_onboarding_done_check CHECK (
    onboarding_done <@ ARRAY['empresa', 'whatsapp', 'ia']::TEXT[]
  );

UPDATE aglabs_assistant
SET goals = array_remove(goals, 'organizar')
WHERE 'organizar' = ANY (goals);

ALTER TABLE accounts ALTER COLUMN default_currency SET DEFAULT 'BRL';
ALTER TABLE deals ALTER COLUMN currency SET DEFAULT 'BRL';

UPDATE accounts a
SET default_currency = 'BRL'
WHERE a.default_currency = 'USD'
  AND NOT EXISTS (
    SELECT 1 FROM deals d
    WHERE d.account_id = a.id AND d.currency IS DISTINCT FROM 'BRL'
  );
