BEGIN;

ALTER TABLE public.conversations
  ADD COLUMN lead_stage TEXT NOT NULL DEFAULT 'pending'
  CONSTRAINT conversations_lead_stage_check CHECK (lead_stage IN (
    'pending', 'interested_to_join', 'interested_to_book',
    'ready_to_book', 'ready_to_join', 'booking_follow_up', 'joining_follow_up'
  ));

NOTIFY pgrst, 'reload schema';

COMMIT;
