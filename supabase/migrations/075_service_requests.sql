-- JANSEVA AI: account-isolated service request register.
-- Citizen documents are deliberately not stored by this first migration.
CREATE TABLE IF NOT EXISTS public.service_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  created_by_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  reference_id TEXT NOT NULL,
  applicant_name TEXT NOT NULL CHECK (char_length(trim(applicant_name)) BETWEEN 2 AND 160),
  phone TEXT NOT NULL CHECK (char_length(trim(phone)) BETWEEN 6 AND 32),
  service_type TEXT NOT NULL CHECK (service_type IN (
    'income_certificate', 'domicile_certificate', 'caste_certificate',
    'birth_certificate', 'death_certificate', 'ration_card',
    'pension', 'scholarship', 'utility_bill', 'other'
  )),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'in_progress', 'awaiting_documents', 'completed', 'rejected'
  )),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'urgent')),
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 3000),
  documents_required TEXT[] NOT NULL DEFAULT '{}',
  documents_received TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, reference_id)
);

CREATE INDEX IF NOT EXISTS idx_service_requests_account_created
  ON public.service_requests(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_service_requests_account_status
  ON public.service_requests(account_id, status);

ALTER TABLE public.service_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Account members can view service requests" ON public.service_requests;
CREATE POLICY "Account members can view service requests"
  ON public.service_requests FOR SELECT TO authenticated
  USING (public.is_account_member(account_id, 'viewer'));

DROP POLICY IF EXISTS "Agents can create service requests" ON public.service_requests;
CREATE POLICY "Agents can create service requests"
  ON public.service_requests FOR INSERT TO authenticated
  WITH CHECK (
    public.is_account_member(account_id, 'agent')
    AND created_by_user_id = auth.uid()
  );

DROP POLICY IF EXISTS "Agents can update service requests" ON public.service_requests;
CREATE POLICY "Agents can update service requests"
  ON public.service_requests FOR UPDATE TO authenticated
  USING (public.is_account_member(account_id, 'agent'))
  WITH CHECK (public.is_account_member(account_id, 'agent'));

DROP TRIGGER IF EXISTS set_service_requests_updated_at ON public.service_requests;
CREATE TRIGGER set_service_requests_updated_at
  BEFORE UPDATE ON public.service_requests
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

GRANT SELECT, INSERT, UPDATE ON public.service_requests TO authenticated;
REVOKE ALL ON public.service_requests FROM anon;
