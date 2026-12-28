-- Ensure a document record can only point inside its own account and request folder.
ALTER TABLE public.service_request_documents
  ADD CONSTRAINT service_request_documents_storage_path_scope_check
  CHECK (storage_path LIKE account_id::text || '/' || service_request_id::text || '/%');
