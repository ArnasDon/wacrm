-- Secure, account-isolated citizen document storage for CSC service requests.
-- Documents are private, limited to PDF/JPEG/PNG, and capped at 10 MiB each.
BEGIN;

ALTER TABLE public.service_requests
  ADD CONSTRAINT service_requests_account_id_id_key UNIQUE (account_id, id);

CREATE TABLE public.service_request_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  service_request_id UUID NOT NULL,
  storage_path TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL CHECK (char_length(trim(file_name)) BETWEEN 1 AND 255),
  mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes BETWEEN 1 AND 10485760),
  uploaded_by_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  consent_confirmed BOOLEAN NOT NULL DEFAULT FALSE CHECK (consent_confirmed = TRUE),
  consent_recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT service_request_documents_request_account_fk
    FOREIGN KEY (account_id, service_request_id)
    REFERENCES public.service_requests(account_id, id) ON DELETE CASCADE
);

CREATE INDEX service_request_documents_request_idx
  ON public.service_request_documents(account_id, service_request_id, created_at DESC);

ALTER TABLE public.service_request_documents ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Account members can view request documents"
  ON public.service_request_documents FOR SELECT TO authenticated
  USING (public.is_account_member(account_id, 'viewer'::public.account_role_enum));

CREATE POLICY "Agents can upload request documents with consent"
  ON public.service_request_documents FOR INSERT TO authenticated
  WITH CHECK (
    public.is_account_member(account_id, 'agent'::public.account_role_enum)
    AND uploaded_by_user_id = (SELECT auth.uid())
    AND consent_confirmed = TRUE
  );

CREATE POLICY "Admins can remove request document records"
  ON public.service_request_documents FOR DELETE TO authenticated
  USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

GRANT SELECT, INSERT, DELETE ON public.service_request_documents TO authenticated;
REVOKE ALL ON public.service_request_documents FROM anon;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'csc-documents',
  'csc-documents',
  FALSE,
  10485760,
  ARRAY['application/pdf', 'image/jpeg', 'image/png']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  public = FALSE,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY "CSC members can read documents attached to their requests"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'csc-documents'
    AND EXISTS (
      SELECT 1
      FROM public.service_request_documents d
      WHERE d.storage_path = name
        AND public.is_account_member(d.account_id, 'viewer'::public.account_role_enum)
    )
  );

CREATE POLICY "CSC agents can upload documents into their requests"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'csc-documents'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND (storage.foldername(name))[2] ~ '^[0-9a-fA-F-]{36}$'
    AND EXISTS (
      SELECT 1
      FROM public.service_requests sr
      WHERE sr.account_id = ((storage.foldername(name))[1])::uuid
        AND sr.id = ((storage.foldername(name))[2])::uuid
        AND public.is_account_member(sr.account_id, 'agent'::public.account_role_enum)
    )
  );

CREATE POLICY "CSC admins can delete request documents"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'csc-documents'
    AND EXISTS (
      SELECT 1
      FROM public.service_request_documents d
      WHERE d.storage_path = name
        AND public.is_account_member(d.account_id, 'admin'::public.account_role_enum)
    )
  );

COMMIT;
