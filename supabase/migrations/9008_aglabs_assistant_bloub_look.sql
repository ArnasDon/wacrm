-- ============================================================
-- AG LABS 9008 — avatar on bloub's shapes and faces (#35)
-- ============================================================
-- The avatar now uses bloub's geometry (the OpenBot avatar): 13 shapes
-- and 16 faces. Old values map to the closest new one.
-- ============================================================

ALTER TABLE aglabs_assistant DROP CONSTRAINT IF EXISTS aglabs_assistant_shape_check;
ALTER TABLE aglabs_assistant DROP CONSTRAINT IF EXISTS aglabs_assistant_eyes_check;

UPDATE aglabs_assistant
SET shape = CASE shape WHEN 'star' THEN 'squircle' WHEN 'drop' THEN 'pebble' ELSE shape END,
    eyes = CASE eyes
      WHEN 'dots' THEN 'shy'
      WHEN 'tall' THEN 'wide'
      WHEN 'focused' THEN 'bored'
      ELSE eyes
    END
WHERE shape IN ('star', 'drop') OR eyes IN ('dots', 'tall', 'focused');

ALTER TABLE aglabs_assistant
  ADD CONSTRAINT aglabs_assistant_shape_check CHECK (
    shape IN ('squircle', 'circle', 'pebble', 'capsule', 'triangle', 'hexagon', 'cloud',
              'square', 'diamond', 'pentagon', 'ghost', 'jellyfish', 'octopus')
  );

ALTER TABLE aglabs_assistant
  ADD CONSTRAINT aglabs_assistant_eyes_check CHECK (
    eyes IN ('oval', 'neutral', 'round', 'wide', 'happy', 'laugh', 'angry', 'sad', 'scared',
             'suspicious', 'confused', 'curious', 'proud', 'shy', 'bored', 'sleepy')
  );
