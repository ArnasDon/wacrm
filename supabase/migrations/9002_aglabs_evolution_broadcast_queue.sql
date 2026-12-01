-- ============================================================
-- AG LABS 9002 — server-side broadcast queue for Evolution accounts
-- ============================================================
-- WhatsApp connected by QR code has no official rate limits, so a fast
-- broadcast gets the number banned. Evolution broadcasts are not sent
-- by the browser wizard: they are queued and a cron worker
-- (/api/aglabs/broadcast-queue) sends one message at a time with a
-- random pause and a per-account daily cap.
--
--   whatsapp_config.aglabs_broadcast_min_delay_s / _max_delay_s
--                   random pause between two messages (seconds)
--   whatsapp_config.aglabs_broadcast_daily_limit
--                   max broadcast messages per rolling 24h
--   broadcasts.aglabs_queued          true = owned by the queue worker
--   broadcasts.aglabs_next_send_at    earliest time of the next message
--   broadcasts.aglabs_header_media_url  media override chosen in the wizard
-- ============================================================

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS aglabs_broadcast_min_delay_s INTEGER NOT NULL DEFAULT 8,
  ADD COLUMN IF NOT EXISTS aglabs_broadcast_max_delay_s INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS aglabs_broadcast_daily_limit INTEGER NOT NULL DEFAULT 200;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_config_aglabs_broadcast_pacing_check'
      AND conrelid = 'whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_aglabs_broadcast_pacing_check
      CHECK (
        aglabs_broadcast_min_delay_s >= 3
        AND aglabs_broadcast_max_delay_s >= aglabs_broadcast_min_delay_s
        AND aglabs_broadcast_max_delay_s <= 600
        AND aglabs_broadcast_daily_limit BETWEEN 1 AND 5000
      );
  END IF;
END $$;

ALTER TABLE broadcasts
  ADD COLUMN IF NOT EXISTS aglabs_queued BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS aglabs_next_send_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS aglabs_header_media_url TEXT;

CREATE INDEX IF NOT EXISTS broadcasts_aglabs_queue_idx
  ON broadcasts (aglabs_next_send_at)
  WHERE aglabs_queued AND status = 'sending';
