-- Engage webhook delivery ledger.
-- Stores event IDs so at-least-once webhook retries do not duplicate work.
CREATE TABLE IF NOT EXISTS public.engage_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  org_id TEXT,
  processing_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (processing_status IN ('pending', 'processed', 'failed')),
  payload JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  last_error TEXT
);

CREATE INDEX IF NOT EXISTS idx_engage_webhook_events_pending
  ON public.engage_webhook_events (received_at)
  WHERE processing_status IN ('pending', 'failed');

ALTER TABLE public.engage_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.engage_webhook_events FROM anon, authenticated;
GRANT ALL ON public.engage_webhook_events TO service_role;
