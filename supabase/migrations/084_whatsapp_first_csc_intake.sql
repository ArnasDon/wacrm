-- WhatsApp-first CSC intake: configurable service catalogue and per-conversation intake state.
ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS service_requests_service_type_check;
ALTER TABLE public.service_requests
  ADD CONSTRAINT service_requests_service_type_check
  CHECK (service_type = ANY (ARRAY[
    'income_certificate','domicile_certificate','caste_certificate','pan_card',
    'birth_certificate','death_certificate','ration_card','pension','scholarship','utility_bill','other'
  ]));
ALTER TABLE public.service_requests
  ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS applicant_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS intake_status text NOT NULL DEFAULT 'operator_review'
    CHECK (intake_status IN ('collecting_details','collecting_documents','operator_review','needs_customer','complete'));
CREATE INDEX IF NOT EXISTS service_requests_conversation_idx
  ON public.service_requests(account_id, conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.csc_service_catalog (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  service_code text NOT NULL,
  service_name text NOT NULL,
  description text NOT NULL DEFAULT '',
  required_documents text[] NOT NULL DEFAULT '{}',
  required_fields text[] NOT NULL DEFAULT ARRAY['applicant_name']::text[],
  active boolean NOT NULL DEFAULT true,
  requirements_note text NOT NULL DEFAULT 'Indicative checklist only. CSC operator must verify current official requirements before accepting or submitting an application.',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(account_id, service_code),
  CHECK (char_length(service_code) BETWEEN 2 AND 60),
  CHECK (char_length(service_name) BETWEEN 2 AND 120)
);
ALTER TABLE public.csc_service_catalog ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Account members can view CSC service catalogue" ON public.csc_service_catalog;
CREATE POLICY "Account members can view CSC service catalogue"
  ON public.csc_service_catalog FOR SELECT TO authenticated
  USING (public.is_account_member(account_id, 'viewer'::public.account_role_enum));
DROP POLICY IF EXISTS "CSC admins can manage service catalogue" ON public.csc_service_catalog;
CREATE POLICY "CSC admins can manage service catalogue"
  ON public.csc_service_catalog FOR ALL TO authenticated
  USING (public.is_account_member(account_id, 'admin'::public.account_role_enum))
  WITH CHECK (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE TABLE IF NOT EXISTS public.csc_whatsapp_intake_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  service_request_id uuid REFERENCES public.service_requests(id) ON DELETE SET NULL,
  state text NOT NULL DEFAULT 'welcome'
    CHECK (state IN ('welcome','choose_service','collect_details','collect_documents','operator_review','paused')),
  current_field text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  missing_documents text[] NOT NULL DEFAULT '{}',
  received_documents text[] NOT NULL DEFAULT '{}',
  last_customer_message_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(account_id, conversation_id)
);
ALTER TABLE public.csc_whatsapp_intake_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Account members can view WhatsApp intake sessions" ON public.csc_whatsapp_intake_sessions;
CREATE POLICY "Account members can view WhatsApp intake sessions"
  ON public.csc_whatsapp_intake_sessions FOR SELECT TO authenticated
  USING (public.is_account_member(account_id, 'viewer'::public.account_role_enum));
DROP POLICY IF EXISTS "CSC agents can update WhatsApp intake sessions" ON public.csc_whatsapp_intake_sessions;
CREATE POLICY "CSC agents can update WhatsApp intake sessions"
  ON public.csc_whatsapp_intake_sessions FOR ALL TO authenticated
  USING (public.is_account_member(account_id, 'agent'::public.account_role_enum))
  WITH CHECK (public.is_account_member(account_id, 'agent'::public.account_role_enum));

INSERT INTO public.csc_service_catalog
  (account_id, service_code, service_name, description, required_documents, required_fields)
SELECT a.id, s.service_code, s.service_name, s.description, s.required_documents, s.required_fields
FROM public.accounts a
CROSS JOIN (VALUES
  ('income_certificate','Income Certificate','Income certificate assistance',
   ARRAY['Applicant Aadhaar or other accepted identity proof','Address proof','Income proof / supporting family income documents','Passport-size photograph']::text[],
   ARRAY['applicant_name','father_or_guardian_name','date_of_birth','full_address','district','purpose']::text[]),
  ('domicile_certificate','Domicile Certificate','Domicile certificate assistance',
   ARRAY['Applicant identity proof','Residence proof','Date-of-birth proof','Passport-size photograph']::text[],
   ARRAY['applicant_name','father_or_guardian_name','date_of_birth','full_address','district']::text[]),
  ('caste_certificate','Caste Certificate','Caste certificate assistance',
   ARRAY['Applicant identity proof','Residence proof','Family / parent caste proof or existing certificate, if applicable','Passport-size photograph']::text[],
   ARRAY['applicant_name','father_or_guardian_name','date_of_birth','full_address','district','caste_category']::text[]),
  ('pan_card','PAN Card','PAN application assistance',
   ARRAY['Proof of identity accepted for PAN','Proof of date of birth accepted for PAN','Proof of address if required for selected application mode','Recent photograph and signature where required']::text[],
   ARRAY['applicant_name','father_or_guardian_name','date_of_birth','full_address','email_optional']::text[])
) AS s(service_code,service_name,description,required_documents,required_fields)
ON CONFLICT (account_id, service_code) DO NOTHING;
COMMENT ON TABLE public.csc_service_catalog IS
  'Per-CSC WhatsApp service menu. Document checklists are configurable guidance and must be verified by the operator against current official requirements.';
COMMENT ON TABLE public.csc_whatsapp_intake_sessions IS
  'Conversation state for WhatsApp-first CSC intake. Webhook writes use service role; account members can review.';
