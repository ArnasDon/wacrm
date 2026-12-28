-- Keep operator workflow status separate from the status reported by the government portal.
ALTER TABLE public.service_requests
  ADD COLUMN IF NOT EXISTS official_reference_id TEXT,
  ADD COLUMN IF NOT EXISTS official_status TEXT NOT NULL DEFAULT 'not_submitted',
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;

ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS service_requests_official_status_check;

ALTER TABLE public.service_requests
  ADD CONSTRAINT service_requests_official_status_check
  CHECK (official_status IN (
    'not_submitted', 'submitted', 'in_process', 'approved', 'rejected', 'ready', 'unknown'
  ));

ALTER TABLE public.service_requests
  ADD CONSTRAINT service_requests_official_reference_length_check
  CHECK (official_reference_id IS NULL OR char_length(official_reference_id) <= 120);
