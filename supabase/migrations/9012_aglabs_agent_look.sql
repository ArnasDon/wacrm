-- ============================================================
-- AG LABS 9012 — the customer-service agent's look
-- ============================================================
-- In Modo Assistente the customer-service agent (upstream ai_configs) is
-- a second character next to the assistant, with its own name and avatar
-- in the sidebar and on its page. Only the team sees them: customers see
-- the business on WhatsApp, so the name is not sent to the AI.
--
--   agent_name / agent_shape / agent_eyes / agent_color / agent_finish
--     same values as the assistant's look (9010, 9011); defaults in
--     src/aglabs/assistant/look.ts (DEFAULT_AGENT_LOOK)
--
-- Same row and policies as the assistant (members read, admins change).
-- Like `finish`, a changed look alone doesn't count as data when an
-- invitation is redeemed (redeem_invitation, 9011).
-- ============================================================

ALTER TABLE aglabs_assistant
  ADD COLUMN IF NOT EXISTS agent_name TEXT NOT NULL DEFAULT 'Atendimento',
  ADD COLUMN IF NOT EXISTS agent_shape TEXT NOT NULL DEFAULT 'squircle',
  ADD COLUMN IF NOT EXISTS agent_eyes TEXT NOT NULL DEFAULT 'round',
  ADD COLUMN IF NOT EXISTS agent_color TEXT NOT NULL DEFAULT '#10B981',
  ADD COLUMN IF NOT EXISTS agent_finish TEXT NOT NULL DEFAULT 'plush';

ALTER TABLE aglabs_assistant DROP CONSTRAINT IF EXISTS aglabs_assistant_agent_name_check;
ALTER TABLE aglabs_assistant DROP CONSTRAINT IF EXISTS aglabs_assistant_agent_shape_check;
ALTER TABLE aglabs_assistant DROP CONSTRAINT IF EXISTS aglabs_assistant_agent_eyes_check;
ALTER TABLE aglabs_assistant DROP CONSTRAINT IF EXISTS aglabs_assistant_agent_color_check;
ALTER TABLE aglabs_assistant DROP CONSTRAINT IF EXISTS aglabs_assistant_agent_finish_check;

ALTER TABLE aglabs_assistant
  ADD CONSTRAINT aglabs_assistant_agent_name_check
    CHECK (char_length(btrim(agent_name)) BETWEEN 1 AND 24),
  ADD CONSTRAINT aglabs_assistant_agent_shape_check CHECK (
    agent_shape IN ('squircle', 'bubble', 'circle', 'pebble', 'capsule', 'triangle', 'hexagon', 'cloud',
                    'square', 'diamond', 'pentagon', 'ghost', 'jellyfish', 'octopus')
  ),
  ADD CONSTRAINT aglabs_assistant_agent_eyes_check CHECK (
    agent_eyes IN ('oval', 'round', 'wide', 'happy', 'laugh', 'sad', 'suspicious', 'confused',
                   'curious', 'shy', 'bored', 'sleepy')
  ),
  ADD CONSTRAINT aglabs_assistant_agent_color_check
    CHECK (agent_color ~ '^#[0-9A-Fa-f]{6}$'),
  ADD CONSTRAINT aglabs_assistant_agent_finish_check
    CHECK (agent_finish IN ('plush', 'flat'));
