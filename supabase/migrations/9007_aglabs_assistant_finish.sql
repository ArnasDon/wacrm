-- ============================================================
-- AG LABS 9007 — assistant finish and more eyes (#35)
-- ============================================================
--   finish   'plush' (Pelúcia, soft fur texture) or 'flat' (Plano)
--   eyes     adds dots, tall, focused and curious
-- ============================================================

ALTER TABLE aglabs_assistant
  ADD COLUMN IF NOT EXISTS finish TEXT NOT NULL DEFAULT 'plush';

ALTER TABLE aglabs_assistant DROP CONSTRAINT IF EXISTS aglabs_assistant_finish_check;
ALTER TABLE aglabs_assistant
  ADD CONSTRAINT aglabs_assistant_finish_check CHECK (finish IN ('plush', 'flat'));

ALTER TABLE aglabs_assistant DROP CONSTRAINT IF EXISTS aglabs_assistant_eyes_check;
ALTER TABLE aglabs_assistant
  ADD CONSTRAINT aglabs_assistant_eyes_check CHECK (
    eyes IN ('oval', 'round', 'happy', 'sleepy', 'wide', 'dots', 'tall', 'focused', 'curious')
  );
