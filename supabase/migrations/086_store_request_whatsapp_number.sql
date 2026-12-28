ALTER TABLE public.service_requests
  ADD COLUMN IF NOT EXISTS whatsapp_phone_number_id text;
