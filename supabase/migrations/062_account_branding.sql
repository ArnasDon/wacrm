-- ============================================================
-- 062_account_branding
--
-- Business profile: each account (a client business) gets a logo, and
-- the business name typed at sign-up becomes the account name.
--
--   1. accounts.logo_url — public URL of the logo in the new
--      `account-logos` bucket. NULL = no logo (the app's own icon shows).
--   2. `account-logos` storage bucket — public read (the URL is shown in
--      the sidebar and invite pages), 1 MB, PNG / JPEG / WebP only. SVG is
--      deliberately not allowed: an SVG served from a public bucket can
--      carry script.
--      There are NO insert / update / delete policies for clients: the
--      upload goes through POST /api/account/logo, which checks the
--      caller is an admin of the account and writes with the service
--      role. Objects live under `<account_id>/…`.
--   3. handle_new_user() reads `business_name` from the sign-up metadata
--      and uses it as the account name, falling back to the person's
--      name, then email, as before.
--
-- Idempotent — safe to re-run.
-- ============================================================

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS logo_url TEXT;

COMMENT ON COLUMN accounts.logo_url IS
  'Public URL of the business logo (account-logos bucket). NULL = none.';

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'account-logos',
  'account-logos',
  TRUE,
  1048576, -- 1 MB
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Account logos are publicly readable" ON storage.objects;
CREATE POLICY "Account logos are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'account-logos');

-- ------------------------------------------------------------
-- Sign-up: business name → account name
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name TEXT;
  v_business_name TEXT;
  v_account_id UUID;
BEGIN
  v_full_name := COALESCE(NEW.raw_user_meta_data->>'full_name', '');
  -- Trimmed and capped at the same 80 characters PATCH /api/account allows.
  v_business_name := LEFT(BTRIM(COALESCE(NEW.raw_user_meta_data->>'business_name', '')), 80);

  INSERT INTO public.accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_business_name, ''), NULLIF(v_full_name, ''), NEW.email, 'My account'),
    NEW.id
  )
  RETURNING id INTO v_account_id;

  INSERT INTO public.profiles (user_id, full_name, email, account_id, account_role)
  VALUES (NEW.id, v_full_name, NEW.email, v_account_id, 'owner');

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to bootstrap account/profile for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user() OWNER TO postgres;
