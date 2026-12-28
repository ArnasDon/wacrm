-- New WhatsApp conversations should enter the CSC bot journey by default.
-- Existing conversations retain their current personal-reply pause setting.
ALTER TABLE public.conversations
  ALTER COLUMN ai_autoreply_disabled SET DEFAULT false;
