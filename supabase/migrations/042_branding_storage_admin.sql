-- ============================================================
-- 042_branding_storage_admin
--
-- Tighten branding-logos storage RLS to admin+ (owner+admin).
--
-- Migration 041 allowed any member (viewer+) to INSERT/UPDATE/DELETE
-- via EXISTS(profiles where account_id = foldername[1]). Branding
-- assets (logo, favicon) are org identity — only admins should
-- mutate them, mirroring the accounts_update policy (017:633)
-- which already restricts accounts.brand_* writes to admin+.
--
-- This migration upgrades the three write policies to
-- is_account_member(account_id,'admin') so viewer/agent uploads
-- get 403 even if they bypass the BrandingPanel UI guard
-- (canEditSettings). Reads remain public (bucket is public).
--
-- Uses the same account_id extraction as 041:
--   (storage.foldername(name))[1] = 'account-<uuid>'
--   substring(... from 9) strips 'account-' prefix to get UUID text,
--   cast to UUID for is_account_member.
--
-- Mirrors chat-media precedent but with min_role='admin'.
-- Idempotent — safe to re-run.
-- ============================================================

DROP POLICY IF EXISTS "Members can upload branding logos" ON storage.objects;
DROP POLICY IF EXISTS "Admins can upload branding logos" ON storage.objects;
CREATE POLICY "Admins can upload branding logos"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'branding-logos'
    AND (storage.foldername(name))[1] ~ '^account-[0-9a-fA-F-]{36}$'
    AND is_account_member(
      substring((storage.foldername(name))[1] from 9)::uuid,
      'admin'
    )
  );

DROP POLICY IF EXISTS "Members can update branding logos" ON storage.objects;
DROP POLICY IF EXISTS "Admins can update branding logos" ON storage.objects;
CREATE POLICY "Admins can update branding logos"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'branding-logos'
    AND (storage.foldername(name))[1] ~ '^account-[0-9a-fA-F-]{36}$'
    AND is_account_member(
      substring((storage.foldername(name))[1] from 9)::uuid,
      'admin'
    )
  );

DROP POLICY IF EXISTS "Members can delete branding logos" ON storage.objects;
DROP POLICY IF EXISTS "Admins can delete branding logos" ON storage.objects;
CREATE POLICY "Admins can delete branding logos"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'branding-logos'
    AND (storage.foldername(name))[1] ~ '^account-[0-9a-fA-F-]{36}$'
    AND is_account_member(
      substring((storage.foldername(name))[1] from 9)::uuid,
      'admin'
    )
  );
