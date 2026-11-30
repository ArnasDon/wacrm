-- ============================================================
-- 041_branding_storage.sql
--
-- Storage bucket for per-account branding assets (logos + favicon).
--
-- Mirrors the `chat-media` bucket (migration 023) and its
-- account-scoped RLS (023 + 020), with two differences:
--
--   1. Separate bucket so branding assets and chat attachments stay
--      conceptually distinct and can diverge on size / retention
--      without touching inbox flows.
--
--   2. Tighter size limit: 4 MiB. Logos/favicons are tiny images —
--      they never need the 16 MiB video ceiling that chat-media
--      carries for Meta video caps.
--
-- Path convention (same account-scoping as chat-media post-020):
--   branding-logos/account-<account_id>/logo-<timestamp>.<ext>
--   branding-logos/account-<account_id>/favicon-<timestamp>.<ext>
-- The bucket is public so logos can render via getPublicUrl without
-- auth; writes are scoped to account members via the path's first
-- segment. No per-user legacy path — branding assets have always
-- been account-scoped.
--
-- Allowed MIME: png, jpeg, webp, svg — same set the builder will
-- validate client-side (see src/lib/brand.ts + profile-form pattern).
-- SVG is `image/svg+xml` on the wire.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- ============================================================
-- 1. branding-logos storage bucket
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'branding-logos',
  'branding-logos',
  TRUE,
  4194304, -- 4 MiB
  ARRAY[
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/svg+xml'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ============================================================
-- 2. Storage RLS — account-scoped writes, public reads
--
-- Same predicate shape as migration 023's chat-media policies:
-- writes are allowed when the path's first segment is
-- `account-<account_id>` for an account the caller belongs to.
-- Reads are public (bucket is public so <img> tags work without
-- signed URLs).
--
-- Drop-then-create (Postgres has no CREATE POLICY IF NOT EXISTS).
-- ============================================================
DROP POLICY IF EXISTS "Branding logos are publicly readable" ON storage.objects;
CREATE POLICY "Branding logos are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'branding-logos');

DROP POLICY IF EXISTS "Members can upload branding logos" ON storage.objects;
CREATE POLICY "Members can upload branding logos"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'branding-logos'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can update branding logos" ON storage.objects;
CREATE POLICY "Members can update branding logos"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'branding-logos'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can delete branding logos" ON storage.objects;
CREATE POLICY "Members can delete branding logos"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'branding-logos'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );
