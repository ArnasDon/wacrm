-- ============================================================
-- CRM — full install (fresh deployment, all migrations)
-- Migrations 001 through 088, in order.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/full-install.sql 001 002 003 004 005 006 007 008 009 010 011 012 013 014 015 016 017 018 019 020 021 022 023 024 025 026 027 028 029 030 031 032 033 034 035 036 037 038 039 040 041 042 043 044 045 046 047 048 049 050 051 052 053 054 055 056 057 058 059 060 061 062 063 064 065 066 067 068 069 070 071 072 073 074 075 076 077 078 079 080 081 082 083 084 085 086 087 088
--
-- HOW TO APPLY
--   1. Supabase Cloud -> SQL Editor -> New query, on an EMPTY project.
--   2. Paste this whole file and run it ONCE.
--   3. THEN deploy the app code.
--
-- Not re-runnable: it stops at the first check if the CRM is already
-- there. On a database with data use the per-release bundles instead.
--
-- It runs as several transactions: 054 and most migrations from 070 on carry
-- their own BEGIN/COMMIT, and there is one more COMMIT after 060, because
-- Postgres will not use a new enum value in the transaction that adds it. Warnings about COMMIT are
-- expected and harmless. If it fails halfway, start again from an empty
-- project.
--
-- One statement is not purely additive: 037 drops the 4-argument
-- filter_contacts_by_tags so it can be recreated with a 5th, defaulted
-- parameter. That is safe during the window before the redeploy,
-- because the app calls this function with *named* parameters and the
-- new p_source defaults to NULL — the old 4-argument calls still
-- resolve.
-- ============================================================

-- ############################################################
-- ##  COMPROBACION PREVIA (no cambia nada)
-- ############################################################
-- Reejecutar este archivo sobre una base en uso NO es inocuo: la 054
-- confirma su propia transaccion, asi que las funciones y politicas
-- viejas de la 001 a la 054 quedarian puestas encima de las nuevas.
DO $guard$
BEGIN
  IF to_regclass('public.accounts') IS NOT NULL THEN
    RAISE EXCEPTION 'Esta base ya tiene el CRM instalado: usa los bundles de cada entrega, no full-install.sql';
  END IF;
END
$guard$;
-- ############################################################
-- ##  PERMISOS POR DEFECTO DE LA API
-- ############################################################
-- De la 001 a la 058, las migraciones dan por hecho que una tabla nueva
-- de public nace accesible para anon, authenticated y service_role, y
-- despues cierran lo que toca. Supabase ha retirado ese permiso por
-- defecto en los proyectos nuevos. Sin el, ni el servidor podria leer las
-- tablas. Se abre mientras corre este script y, al final, se deja como
-- estaba. Desde la 059 cada migracion concede lo suyo.
DO $grants$
DECLARE r text; closed text := '';
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_default_acl d, aclexplode(d.defaclacl) a
      WHERE d.defaclrole = current_user::regrole AND d.defaclnamespace = 'public'::regnamespace
        AND d.defaclobjtype = 'r' AND a.grantee = r::regrole AND a.privilege_type = 'SELECT'
    ) THEN
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', r);
      closed := closed || ',' || r;
    END IF;
  END LOOP;
  PERFORM set_config('wacrm.closed_default_grants', ltrim(closed, ','), false);
END
$grants$;

-- ############################################################
-- ##  001_initial_schema.sql
-- ############################################################

-- ============================================================
-- Idempotent migration — safe to run multiple times.
-- Uses IF NOT EXISTS for tables/indexes and DROP IF EXISTS
-- for policies/triggers (Postgres has no CREATE POLICY IF NOT EXISTS).
-- ============================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================================
-- PROFILES
-- ============================================================
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  avatar_url TEXT,
  role TEXT DEFAULT 'user',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id)
);

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view own profile" ON profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON profiles;
CREATE POLICY "Users can view own profile" ON profiles FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can update own profile" ON profiles FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY "Users can insert own profile" ON profiles FOR INSERT WITH CHECK (auth.uid() = user_id);

-- ============================================================
-- CONTACTS
-- ============================================================
CREATE TABLE IF NOT EXISTS contacts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  name TEXT,
  email TEXT,
  company TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contacts_user_id ON contacts(user_id);
CREATE INDEX IF NOT EXISTS idx_contacts_phone ON contacts(phone);

ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own contacts" ON contacts;
CREATE POLICY "Users can manage own contacts" ON contacts FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- TAGS
-- ============================================================
CREATE TABLE IF NOT EXISTS tags (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#3b82f6',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE tags ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own tags" ON tags;
CREATE POLICY "Users can manage own tags" ON tags FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- CONTACT_TAGS (many-to-many)
-- ============================================================
CREATE TABLE IF NOT EXISTS contact_tags (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  tag_id UUID NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(contact_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_contact_tags_contact ON contact_tags(contact_id);
CREATE INDEX IF NOT EXISTS idx_contact_tags_tag ON contact_tags(tag_id);

ALTER TABLE contact_tags ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage contact tags" ON contact_tags;
CREATE POLICY "Users can manage contact tags" ON contact_tags FOR ALL
  USING (EXISTS (SELECT 1 FROM contacts WHERE contacts.id = contact_tags.contact_id AND contacts.user_id = auth.uid()));

-- ============================================================
-- CUSTOM_FIELDS
-- ============================================================
CREATE TABLE IF NOT EXISTS custom_fields (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  field_name TEXT NOT NULL,
  field_type TEXT NOT NULL DEFAULT 'text',
  field_options JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE custom_fields ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own custom fields" ON custom_fields;
CREATE POLICY "Users can manage own custom fields" ON custom_fields FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- CONTACT_CUSTOM_VALUES
-- ============================================================
CREATE TABLE IF NOT EXISTS contact_custom_values (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  custom_field_id UUID NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE,
  value TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(contact_id, custom_field_id)
);

ALTER TABLE contact_custom_values ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage custom values" ON contact_custom_values;
CREATE POLICY "Users can manage custom values" ON contact_custom_values FOR ALL
  USING (EXISTS (SELECT 1 FROM contacts WHERE contacts.id = contact_custom_values.contact_id AND contacts.user_id = auth.uid()));

-- ============================================================
-- CONTACT_NOTES
-- ============================================================
CREATE TABLE IF NOT EXISTS contact_notes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  note_text TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE contact_notes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own notes" ON contact_notes;
CREATE POLICY "Users can manage own notes" ON contact_notes FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- CONVERSATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'closed')),
  assigned_agent_id UUID,
  last_message_text TEXT,
  last_message_at TIMESTAMPTZ,
  unread_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_user_id ON conversations(user_id);
CREATE INDEX IF NOT EXISTS idx_conversations_contact_id ON conversations(contact_id);

ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own conversations" ON conversations;
CREATE POLICY "Users can manage own conversations" ON conversations FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- MESSAGES
-- ============================================================
CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'agent', 'bot')),
  sender_id UUID,
  content_type TEXT NOT NULL DEFAULT 'text' CHECK (content_type IN ('text', 'image', 'document', 'audio', 'video', 'location', 'template')),
  content_text TEXT,
  media_url TEXT,
  template_name TEXT,
  message_id TEXT,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sending', 'sent', 'delivered', 'read', 'failed')),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_message_id ON messages(message_id);

ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view own messages" ON messages;
DROP POLICY IF EXISTS "Service role can insert messages" ON messages;
CREATE POLICY "Users can view own messages" ON messages FOR ALL
  USING (EXISTS (SELECT 1 FROM conversations WHERE conversations.id = messages.conversation_id AND conversations.user_id = auth.uid()));
CREATE POLICY "Service role can insert messages" ON messages FOR INSERT WITH CHECK (true);

-- ============================================================
-- WHATSAPP_CONFIG
-- ============================================================
CREATE TABLE IF NOT EXISTS whatsapp_config (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  phone_number_id TEXT NOT NULL,
  waba_id TEXT,
  access_token TEXT NOT NULL,
  verify_token TEXT,
  status TEXT NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected', 'disconnected')),
  connected_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id)
);

ALTER TABLE whatsapp_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own config" ON whatsapp_config;
CREATE POLICY "Users can manage own config" ON whatsapp_config FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- MESSAGE_TEMPLATES
-- ============================================================
CREATE TABLE IF NOT EXISTS message_templates (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Marketing' CHECK (category IN ('Marketing', 'Utility', 'Authentication')),
  language TEXT DEFAULT 'en_US',
  header_type TEXT CHECK (header_type IN ('text', 'image', 'video', 'document')),
  header_content TEXT,
  body_text TEXT NOT NULL,
  footer_text TEXT,
  buttons JSONB,
  status TEXT DEFAULT 'Draft' CHECK (status IN ('Draft', 'Pending', 'Approved', 'Rejected')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE message_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own templates" ON message_templates;
CREATE POLICY "Users can manage own templates" ON message_templates FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- PIPELINES
-- ============================================================
CREATE TABLE IF NOT EXISTS pipelines (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE pipelines ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own pipelines" ON pipelines;
CREATE POLICY "Users can manage own pipelines" ON pipelines FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- PIPELINE_STAGES
-- ============================================================
CREATE TABLE IF NOT EXISTS pipeline_stages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  pipeline_id UUID NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#3b82f6',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pipeline_stages_pipeline ON pipeline_stages(pipeline_id);

ALTER TABLE pipeline_stages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage pipeline stages" ON pipeline_stages;
CREATE POLICY "Users can manage pipeline stages" ON pipeline_stages FOR ALL
  USING (EXISTS (SELECT 1 FROM pipelines WHERE pipelines.id = pipeline_stages.pipeline_id AND pipelines.user_id = auth.uid()));

-- ============================================================
-- DEALS
-- ============================================================
CREATE TABLE IF NOT EXISTS deals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  pipeline_id UUID NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
  stage_id UUID NOT NULL REFERENCES pipeline_stages(id),
  contact_id UUID NOT NULL REFERENCES contacts(id),
  conversation_id UUID REFERENCES conversations(id),
  title TEXT NOT NULL,
  value NUMERIC(12,2) NOT NULL DEFAULT 0,
  currency TEXT DEFAULT 'USD',
  notes TEXT,
  expected_close_date DATE,
  status TEXT DEFAULT 'active',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deals_pipeline ON deals(pipeline_id);
CREATE INDEX IF NOT EXISTS idx_deals_stage ON deals(stage_id);

ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own deals" ON deals;
CREATE POLICY "Users can manage own deals" ON deals FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- BROADCASTS
-- ============================================================
CREATE TABLE IF NOT EXISTS broadcasts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  template_name TEXT NOT NULL,
  template_language TEXT NOT NULL DEFAULT 'en_US',
  template_variables JSONB,
  audience_filter JSONB,
  scheduled_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'failed')),
  total_recipients INTEGER DEFAULT 0,
  sent_count INTEGER DEFAULT 0,
  delivered_count INTEGER DEFAULT 0,
  read_count INTEGER DEFAULT 0,
  replied_count INTEGER DEFAULT 0,
  failed_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE broadcasts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own broadcasts" ON broadcasts;
CREATE POLICY "Users can manage own broadcasts" ON broadcasts FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- BROADCAST_RECIPIENTS
-- ============================================================
CREATE TABLE IF NOT EXISTS broadcast_recipients (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  broadcast_id UUID NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'delivered', 'read', 'replied', 'failed')),
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,
  replied_at TIMESTAMPTZ,
  error_message TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_broadcast ON broadcast_recipients(broadcast_id);

ALTER TABLE broadcast_recipients ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage broadcast recipients" ON broadcast_recipients;
CREATE POLICY "Users can manage broadcast recipients" ON broadcast_recipients FOR ALL
  USING (EXISTS (SELECT 1 FROM broadcasts WHERE broadcasts.id = broadcast_recipients.broadcast_id AND broadcasts.user_id = auth.uid()));

-- ============================================================
-- UPDATED_AT TRIGGER FUNCTION
-- ============================================================
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply to tables with updated_at — drop existing triggers first to avoid conflicts
DROP TRIGGER IF EXISTS set_updated_at ON profiles;
DROP TRIGGER IF EXISTS set_updated_at ON contacts;
DROP TRIGGER IF EXISTS set_updated_at ON conversations;
DROP TRIGGER IF EXISTS set_updated_at ON whatsapp_config;
DROP TRIGGER IF EXISTS set_updated_at ON message_templates;
DROP TRIGGER IF EXISTS set_updated_at ON deals;
DROP TRIGGER IF EXISTS set_updated_at ON broadcasts;

CREATE TRIGGER set_updated_at BEFORE UPDATE ON profiles FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON contacts FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON conversations FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON whatsapp_config FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON message_templates FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON deals FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON broadcasts FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- AUTO-CREATE PROFILE ON USER SIGNUP
-- Uses SECURITY DEFINER with owner=postgres (bypasses RLS).
-- EXCEPTION block ensures signup still succeeds even if profile
-- insert fails — profile can be created later if needed.
-- ============================================================
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP FUNCTION IF EXISTS public.handle_new_user();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (user_id, full_name, email)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    NEW.email
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create profile for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user() OWNER TO postgres;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================================
-- ENABLE REALTIME for key tables (idempotent via DO block)
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE messages;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'conversations'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE conversations;
  END IF;
END $$;

-- ############################################################
-- ##  002_pipelines_enhancements.sql
-- ############################################################

-- ============================================================
-- Pipeline enhancements:
--   * deals.assigned_to — optional FK to profiles.id
--   * deals.status — CHECK constraint (’open’, ’won’, ’lost’)
--     (replaces the old default ’active’ with spec-compliant values)
--
-- Idempotent: safe to run multiple times.
-- ============================================================

-- Add assigned_to (nullable, FK to profiles)
ALTER TABLE deals
  ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_deals_assigned_to ON deals(assigned_to);

-- Normalize status values: any existing ’active’ row becomes ’open’
UPDATE deals SET status = 'open' WHERE status = 'active' OR status IS NULL;

-- Replace the old default and enforce allowed values
ALTER TABLE deals ALTER COLUMN status SET DEFAULT 'open';

-- Drop prior CHECK if any (none in 001, but be idempotent)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'deals_status_check' AND conrelid = 'deals'::regclass
  ) THEN
    ALTER TABLE deals DROP CONSTRAINT deals_status_check;
  END IF;
END $$;

ALTER TABLE deals
  ADD CONSTRAINT deals_status_check CHECK (status IN ('open', 'won', 'lost'));

-- ############################################################
-- ##  003_broadcast_recipient_wamid.sql
-- ############################################################

-- ============================================================
-- Broadcast recipient correlation + aggregate counts
--
-- Problem this solves:
--   * broadcast_recipients had no column to correlate with Meta’s
--     message id, so webhook status updates (sent/delivered/read)
--     could not be mirrored into the recipient row and the broadcast
--     aggregate counts never advanced.
--   * aggregate counts on `broadcasts` (sent/delivered/read/replied/
--     failed) were updated ad-hoc by the sender, which drifted quickly
--     once webhooks arrived out of band.
--
-- This migration:
--   1. Adds whatsapp_message_id (+ unique index) so webhooks can find
--      a recipient given Meta’s message id.
--   2. Adds a composite index on (broadcast_id, status) so the
--      aggregate trigger’s COUNT(*) FILTER scans are fast.
--   3. Installs an AFTER INSERT/UPDATE/DELETE trigger on
--      broadcast_recipients that re-aggregates the parent broadcasts
--      row. Keeps writer code trivial — the webhook + hook only touch
--      the recipient row; counts stay consistent automatically.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE broadcast_recipients
  ADD COLUMN IF NOT EXISTS whatsapp_message_id TEXT;

-- UNIQUE so webhook retries can’t create duplicate correlations.
CREATE UNIQUE INDEX IF NOT EXISTS idx_broadcast_recipients_wamid
  ON broadcast_recipients (whatsapp_message_id)
  WHERE whatsapp_message_id IS NOT NULL;

-- Fast path for the aggregate trigger’s COUNT(*) FILTER subqueries.
CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_broadcast_status
  ON broadcast_recipients (broadcast_id, status);

-- ============================================================
-- Aggregate trigger
-- ============================================================
CREATE OR REPLACE FUNCTION public.recompute_broadcast_counts(bid UUID)
RETURNS VOID AS $$
BEGIN
  UPDATE broadcasts b SET
    sent_count      = agg.sent_count,
    delivered_count = agg.delivered_count,
    read_count      = agg.read_count,
    replied_count   = agg.replied_count,
    failed_count    = agg.failed_count,
    updated_at      = NOW()
  FROM (
    SELECT
      COUNT(*) FILTER (WHERE status IN ('sent','delivered','read','replied')) AS sent_count,
      COUNT(*) FILTER (WHERE status IN ('delivered','read','replied'))        AS delivered_count,
      COUNT(*) FILTER (WHERE status IN ('read','replied'))                    AS read_count,
      COUNT(*) FILTER (WHERE status = 'replied')                              AS replied_count,
      COUNT(*) FILTER (WHERE status = 'failed')                               AS failed_count
    FROM broadcast_recipients
    WHERE broadcast_id = bid
  ) agg
  WHERE b.id = bid;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.broadcast_recipient_aggregate_trigger()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.recompute_broadcast_counts(OLD.broadcast_id);
    RETURN OLD;
  END IF;

  -- INSERT or UPDATE — only recompute when status changed (or on fresh insert)
  IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM public.recompute_broadcast_counts(NEW.broadcast_id);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS broadcast_recipients_aggregate ON broadcast_recipients;
CREATE TRIGGER broadcast_recipients_aggregate
AFTER INSERT OR UPDATE OR DELETE ON broadcast_recipients
FOR EACH ROW EXECUTE FUNCTION public.broadcast_recipient_aggregate_trigger();

-- ############################################################
-- ##  004_contact_delete_set_null.sql
-- ############################################################

-- ============================================================
-- Allow contact deletion without wiping history.
--
-- broadcast_recipients.contact_id and deals.contact_id were declared
-- NOT NULL REFERENCES contacts(id) with no ON DELETE action, so
-- Postgres defaults to NO ACTION. The first time a user tried to
-- delete a contact that had ever received a broadcast or been
-- attached to a deal, the delete failed with:
--
--   ERROR 23503: update or delete on table "contacts" violates
--   foreign key constraint ... on table <other>
--
-- CASCADE is the wrong fix — it would silently wipe historical
-- broadcast recipient rows (breaking audit + retroactively moving
-- broadcasts.sent_count / delivered_count / read_count etc. via the
-- aggregate trigger) and deal rows.
--
-- SET NULL is the right fix: history rows survive with a NULL
-- contact_id. The UI is already null-safe (contact?.name ?? ’Unknown’,
-- contact?.phone, etc.).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ── broadcast_recipients.contact_id ────────────────────────────
ALTER TABLE broadcast_recipients
  ALTER COLUMN contact_id DROP NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'broadcast_recipients_contact_id_fkey'
      AND conrelid = 'broadcast_recipients'::regclass
  ) THEN
    ALTER TABLE broadcast_recipients
      DROP CONSTRAINT broadcast_recipients_contact_id_fkey;
  END IF;
END $$;

ALTER TABLE broadcast_recipients
  ADD CONSTRAINT broadcast_recipients_contact_id_fkey
    FOREIGN KEY (contact_id) REFERENCES contacts(id)
    ON DELETE SET NULL;

-- ── deals.contact_id ───────────────────────────────────────────
ALTER TABLE deals
  ALTER COLUMN contact_id DROP NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'deals_contact_id_fkey'
      AND conrelid = 'deals'::regclass
  ) THEN
    ALTER TABLE deals
      DROP CONSTRAINT deals_contact_id_fkey;
  END IF;
END $$;

ALTER TABLE deals
  ADD CONSTRAINT deals_contact_id_fkey
    FOREIGN KEY (contact_id) REFERENCES contacts(id)
    ON DELETE SET NULL;

-- ############################################################
-- ##  005_broadcast_counts_incremental.sql
-- ############################################################

-- ============================================================
-- Incremental broadcast aggregate trigger.
--
-- Migration 003 installed a trigger that recomputed every counter
-- (sent/delivered/read/replied/failed) via COUNT(*) FILTER on every
-- row change. For a 10k-recipient broadcast, the send loop produces
-- 10k INSERTs + 10k UPDATEs = 20k full aggregate scans, each walking
-- the (broadcast_id, status) index. Workable at small scale, but
-- O(n²) overall.
--
-- This migration replaces that with an incremental trigger that
-- adjusts the parent broadcast’s counts by ±1 based on the OLD →
-- NEW.status delta. O(1) per recipient change; no scans at all.
--
-- Semantic model (same as the lib/broadcast-status.ts "forward-only
-- ladder" in the webhook):
--   sent_count       = recipients whose status is at or past ’sent’
--   delivered_count  = ... at or past ’delivered’
--   read_count       = ... at or past ’read’
--   replied_count    = status = ’replied’
--   failed_count     = status = ’failed’
--
-- A webhook that advances a recipient pending → sent → delivered →
-- read → replied bumps every rung it crosses by 1. Going to ’failed’
-- only bumps failed_count (and can only happen from pending / sent,
-- enforced in the webhook).
--
-- Keeps the safety net: a public recompute_broadcast_counts() SQL
-- function is retained so ops can run it manually if counts ever
-- drift (e.g. after bulk DB surgery).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- Delta a single column by +1 / -1.
CREATE OR REPLACE FUNCTION public._bcast_bump(bid UUID, col TEXT, delta INT)
RETURNS VOID AS $$
BEGIN
  EXECUTE format(
    'UPDATE broadcasts SET %I = GREATEST(0, %I + $1), updated_at = NOW() WHERE id = $2',
    col, col
  ) USING delta, bid;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Columns this recipient’s status contributes to.
CREATE OR REPLACE FUNCTION public._bcast_cols_for_status(s TEXT)
RETURNS TEXT[] AS $$
BEGIN
  -- ’pending’ contributes to nothing.
  IF s = 'pending' THEN RETURN ARRAY[]::TEXT[]; END IF;
  IF s = 'sent'      THEN RETURN ARRAY['sent_count']; END IF;
  IF s = 'delivered' THEN RETURN ARRAY['sent_count','delivered_count']; END IF;
  IF s = 'read'      THEN RETURN ARRAY['sent_count','delivered_count','read_count']; END IF;
  IF s = 'replied'   THEN RETURN ARRAY['sent_count','delivered_count','read_count','replied_count']; END IF;
  IF s = 'failed'    THEN RETURN ARRAY['failed_count']; END IF;
  RETURN ARRAY[]::TEXT[];
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Replace the trigger body with the incremental version.
CREATE OR REPLACE FUNCTION public.broadcast_recipient_aggregate_trigger()
RETURNS TRIGGER AS $$
DECLARE
  old_cols TEXT[];
  new_cols TEXT[];
  c TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    new_cols := _bcast_cols_for_status(NEW.status);
    FOREACH c IN ARRAY new_cols LOOP
      PERFORM _bcast_bump(NEW.broadcast_id, c, 1);
    END LOOP;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    old_cols := _bcast_cols_for_status(OLD.status);
    FOREACH c IN ARRAY old_cols LOOP
      PERFORM _bcast_bump(OLD.broadcast_id, c, -1);
    END LOOP;
    RETURN OLD;
  END IF;

  -- UPDATE: only care if status changed.
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    old_cols := _bcast_cols_for_status(OLD.status);
    new_cols := _bcast_cols_for_status(NEW.status);
    -- Subtract the old contributions, add the new.
    FOREACH c IN ARRAY old_cols LOOP
      PERFORM _bcast_bump(NEW.broadcast_id, c, -1);
    END LOOP;
    FOREACH c IN ARRAY new_cols LOOP
      PERFORM _bcast_bump(NEW.broadcast_id, c, 1);
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Trigger itself remains the same (INSERT/UPDATE/DELETE) — just its
-- body has been replaced.

-- Safety net — rebuild counts from scratch. Retained as-is so ops can
-- run it on demand if something ever drifts. Matches the incremental
-- trigger’s semantic model exactly.
CREATE OR REPLACE FUNCTION public.recompute_broadcast_counts(bid UUID)
RETURNS VOID AS $$
BEGIN
  UPDATE broadcasts b SET
    sent_count      = agg.sent_count,
    delivered_count = agg.delivered_count,
    read_count      = agg.read_count,
    replied_count   = agg.replied_count,
    failed_count    = agg.failed_count,
    updated_at      = NOW()
  FROM (
    SELECT
      COUNT(*) FILTER (WHERE status IN ('sent','delivered','read','replied')) AS sent_count,
      COUNT(*) FILTER (WHERE status IN ('delivered','read','replied'))        AS delivered_count,
      COUNT(*) FILTER (WHERE status IN ('read','replied'))                    AS read_count,
      COUNT(*) FILTER (WHERE status = 'replied')                              AS replied_count,
      COUNT(*) FILTER (WHERE status = 'failed')                               AS failed_count
    FROM broadcast_recipients
    WHERE broadcast_id = bid
  ) agg
  WHERE b.id = bid;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ############################################################
-- ##  006_automations.sql
-- ############################################################

-- ============================================================
-- 006_automations.sql — Automations feature
--
-- Idempotent migration — safe to run multiple times.
-- Follows the same conventions as 001_initial_schema.sql:
--   IF NOT EXISTS on tables/indexes, DROP IF EXISTS before
--   re-creating policies/triggers (Postgres has no
--   CREATE POLICY IF NOT EXISTS).
-- ============================================================

-- ============================================================
-- AUTOMATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS automations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  trigger_type TEXT NOT NULL,
  trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  execution_count INTEGER NOT NULL DEFAULT 0,
  last_executed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_automations_user_id ON automations(user_id);
-- Partial index tuned for the engine’s hot path: find active automations
-- whose trigger_type matches the fired event. RLS then narrows by user_id.
CREATE INDEX IF NOT EXISTS idx_automations_active_trigger
  ON automations(trigger_type) WHERE is_active = TRUE;

ALTER TABLE automations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own automations" ON automations;
CREATE POLICY "Users can manage own automations" ON automations FOR ALL
  USING (auth.uid() = user_id);

DROP TRIGGER IF EXISTS set_updated_at ON automations;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON automations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- AUTOMATION_STEPS
--
-- `position`       — order within parent scope (root scope or a branch).
-- `parent_step_id` — NULL for root-level steps; set to the Condition
--                    step’s id for steps that live inside one of its
--                    branches.
-- `branch`         — NULL for root steps. For children of a Condition,
--                    ’yes’ or ’no’ identifying which path.
-- ============================================================
CREATE TABLE IF NOT EXISTS automation_steps (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  automation_id UUID NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  parent_step_id UUID REFERENCES automation_steps(id) ON DELETE CASCADE,
  branch TEXT CHECK (branch IN ('yes', 'no')),
  step_type TEXT NOT NULL,
  step_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  position INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_automation_steps_automation_id
  ON automation_steps(automation_id, position);
CREATE INDEX IF NOT EXISTS idx_automation_steps_parent
  ON automation_steps(parent_step_id) WHERE parent_step_id IS NOT NULL;

ALTER TABLE automation_steps ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage steps of own automations" ON automation_steps;
CREATE POLICY "Users can manage steps of own automations" ON automation_steps FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM automations a
      WHERE a.id = automation_steps.automation_id
        AND a.user_id = auth.uid()
    )
  );

-- ============================================================
-- AUTOMATION_LOGS
--
-- user_id is denormalized for simple RLS; contact_id is nullable so
-- history survives contact deletion (mirrors migration 004’s pattern
-- on broadcast_recipients / deals).
-- ============================================================
CREATE TABLE IF NOT EXISTS automation_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  automation_id UUID NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  trigger_event TEXT NOT NULL,
  steps_executed JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('success', 'partial', 'failed')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_automation_logs_automation
  ON automation_logs(automation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_automation_logs_user ON automation_logs(user_id);

ALTER TABLE automation_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view own automation logs" ON automation_logs;
CREATE POLICY "Users can view own automation logs" ON automation_logs FOR ALL
  USING (auth.uid() = user_id);

-- ============================================================
-- AUTOMATION_PENDING_EXECUTIONS
--
-- Queue row created when a running automation hits a `wait` step.
-- The cron endpoint drains rows where run_at <= now() and status =
-- ’pending’, flips them to ’running’, and resumes the automation
-- from `next_step_position` with the saved `context` jsonb.
--
-- Service-role only — writes never originate from the browser, and
-- the engine uses the service-role client. No user policy exposed.
-- ============================================================
CREATE TABLE IF NOT EXISTS automation_pending_executions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  automation_id UUID NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  log_id UUID REFERENCES automation_logs(id) ON DELETE CASCADE,
  parent_step_id UUID REFERENCES automation_steps(id) ON DELETE SET NULL,
  branch TEXT CHECK (branch IN ('yes', 'no')),
  next_step_position INTEGER NOT NULL,
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'done', 'failed')),
  run_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_automation_pending_due
  ON automation_pending_executions(run_at) WHERE status = 'pending';

ALTER TABLE automation_pending_executions ENABLE ROW LEVEL SECURITY;
-- No SELECT/INSERT/UPDATE/DELETE policy for authenticated users — all
-- access is server-side via the service-role key.

-- ############################################################
-- ##  007_automations_increment_counter.sql
-- ############################################################

-- ============================================================
-- 007_automations_increment_counter.sql
--
-- Atomic increment of automations.execution_count + refresh of
-- last_executed_at. Called via PostgREST RPC from the engine.
--
-- Before this, the engine did a read-modify-write:
--   UPDATE automations SET execution_count = <cached + 1> WHERE id = ...
-- so two concurrent dispatches (e.g. the same automation firing for
-- two different contacts in the same second) could both read N and
-- both write N+1, permanently losing one count.
--
-- Idempotent — safe to re-run.
-- ============================================================

CREATE OR REPLACE FUNCTION increment_automation_execution_count(p_automation_id UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE automations
  SET
    execution_count = execution_count + 1,
    last_executed_at = NOW()
  WHERE id = p_automation_id;
$$;

-- Only the service role needs to call this (engine uses the
-- service-role client). Explicitly lock anon / authenticated out so
-- an authenticated user can’t juice someone else’s counter via RPC.
REVOKE ALL ON FUNCTION increment_automation_execution_count(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION increment_automation_execution_count(UUID) FROM anon;
REVOKE ALL ON FUNCTION increment_automation_execution_count(UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION increment_automation_execution_count(UUID) TO service_role;

-- ############################################################
-- ##  008_profile_avatars_storage.sql
-- ############################################################

-- ============================================================
-- 008_profile_avatars_storage.sql
--
-- Creates the `avatars` Supabase Storage bucket and the RLS policies
-- that let each user manage only their own avatar file while letting
-- everyone read (so rendering <img> tags without signed URLs works).
--
-- File path convention used by the app:
--   avatars/{auth.uid()}/avatar-<timestamp>.<ext>
-- The policies rely on the first path segment matching auth.uid()::text.
--
-- Idempotent — safe to re-run.
-- ============================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'avatars',
  'avatars',
  TRUE,
  2097152, -- 2 MB
  ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Policies live on storage.objects. Drop-if-exists because Postgres
-- has no CREATE POLICY IF NOT EXISTS, and we want this migration to
-- re-run cleanly.
DROP POLICY IF EXISTS "Avatars are publicly readable" ON storage.objects;
CREATE POLICY "Avatars are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "Users can upload their own avatar" ON storage.objects;
CREATE POLICY "Users can upload their own avatar"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'avatars'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Users can update their own avatar" ON storage.objects;
CREATE POLICY "Users can update their own avatar"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'avatars'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Users can delete their own avatar" ON storage.objects;
CREATE POLICY "Users can delete their own avatar"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'avatars'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- ############################################################
-- ##  009_message_actions.sql
-- ############################################################

-- ============================================================
-- Chat actions: reply linkage + reactions
--
-- Adds two things the chat UI now needs:
--
--   1. `messages.reply_to_message_id` — a self-FK so a message can
--      point at the message it replies to. We use the internal UUID
--      (not Meta’s message_id text), because Meta IDs aren’t unique
--      across phone numbers and can’t be FK-constrained. The webhook
--      resolves `context.id` from Meta into our internal UUID before
--      writing. ON DELETE SET NULL — a deleted parent must not nuke
--      its replies (which today never happens, but the constraint
--      should match intent).
--
--   2. `message_reactions` table — one row per (message, actor).
--      Reactions arrive concurrently from agents (UI) and customers
--      (webhook). A row-level uniqueness constraint enforces "one
--      reaction per actor per message" without read-modify-write
--      games on a JSONB column.
--
--      `conversation_id` is denormalised purely so Supabase Realtime
--      can filter on it with a plain `eq`. Realtime can’t join.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. Reply linkage on messages
-- ============================================================
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS reply_to_message_id UUID
  REFERENCES messages(id) ON DELETE SET NULL;

-- Partial index — most messages aren’t replies, so skip nulls.
CREATE INDEX IF NOT EXISTS idx_messages_reply_to
  ON messages(reply_to_message_id)
  WHERE reply_to_message_id IS NOT NULL;

-- ============================================================
-- 2. message_reactions
-- ============================================================
CREATE TABLE IF NOT EXISTS message_reactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('customer', 'agent')),
  actor_id UUID,
  emoji TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (message_id, actor_type, actor_id)
);

CREATE INDEX IF NOT EXISTS idx_message_reactions_conversation
  ON message_reactions(conversation_id);

CREATE INDEX IF NOT EXISTS idx_message_reactions_message
  ON message_reactions(message_id);

ALTER TABLE message_reactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users see reactions on their conversations" ON message_reactions;
CREATE POLICY "Users see reactions on their conversations" ON message_reactions FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM conversations c
    WHERE c.id = message_reactions.conversation_id
      AND c.user_id = auth.uid()
  ));

DROP POLICY IF EXISTS "Users insert reactions on their conversations" ON message_reactions;
CREATE POLICY "Users insert reactions on their conversations" ON message_reactions FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM conversations c
    WHERE c.id = message_reactions.conversation_id
      AND c.user_id = auth.uid()
  ));

-- Agents may remove their own reactions. Customer reactions are managed
-- by the webhook (service-role bypass), not the UI.
DROP POLICY IF EXISTS "Users delete their own agent reactions" ON message_reactions;
CREATE POLICY "Users delete their own agent reactions" ON message_reactions FOR DELETE
  USING (
    actor_type = 'agent'
    AND actor_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = message_reactions.conversation_id
        AND c.user_id = auth.uid()
    )
  );

-- Agents may swap their own reaction emoji (UPDATE path is also used by
-- the upsert in /api/whatsapp/react).
DROP POLICY IF EXISTS "Users update their own agent reactions" ON message_reactions;
CREATE POLICY "Users update their own agent reactions" ON message_reactions FOR UPDATE
  USING (
    actor_type = 'agent'
    AND actor_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = message_reactions.conversation_id
        AND c.user_id = auth.uid()
    )
  );

-- Realtime — let the thread subscribe filtered by conversation_id.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'message_reactions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE message_reactions;
  END IF;
END $$;

-- ############################################################
-- ##  010_flows.sql
-- ############################################################

-- ============================================================
-- Conversational Flows: stateful, branching WhatsApp chatbot.
--
-- What this migration adds:
--
--   1. `flows` — the definition envelope (name, trigger config,
--      entry node, fallback policy, status). One row per authored bot.
--
--   2. `flow_nodes` — the graph rows. Edges live INSIDE each node’s
--      `config` JSONB (e.g. each button row carries its own
--      `next_node_key`). Why edges-in-config rather than a separate
--      `flow_edges` table:
--        - The runner only ever asks "given current node X, where does
--          reply Y go?" — that’s a single-row lookup with the JSON
--          already on the row. Splitting edges out forces a join per
--          inbound message.
--        - The builder’s natural unit of edit is the node ("change this
--          button’s label and target"); a side table would force
--          coordinated inserts/deletes on every save.
--      Cross-node integrity is enforced at save-time by the validator
--      (mirrors what `automation_steps`/`validate.ts` already does).
--
--      `node_key` is a STABLE STRING (e.g. "menu_existing"), not the
--      UUID. Edge targets reference node_key, which means:
--        - Cloning a flow doesn’t require UUID rewriting in JSON edges.
--        - Templates ship with human-readable keys.
--        - Direct DB inspection is debuggable.
--      The (flow_id, node_key) UNIQUE constraint guarantees lookup
--      determinism.
--
--   3. `flow_runs` — per-contact runtime state machine. The linchpin
--      is the partial unique index `idx_one_active_run_per_contact`:
--      at most one ACTIVE run per (user_id, contact_id). Two concurrent
--      webhook deliveries trying to start a run both attempt INSERT;
--      the second fails with 23505 and the runner catches & exits.
--      No locking required.
--
--   4. `flow_run_events` — append-only audit. Used by the runner for
--      idempotency (refuses to advance twice on the same Meta
--      message_id) and by the future run-history viewer.
--
--   5. Widens `messages.content_type` CHECK to allow ’interactive’, and
--      adds `messages.interactive_reply_id`. With this, button/list
--      taps become first-class message rows with a queryable reply id
--      instead of getting silently coerced into the "Unsupported
--      message type" fallback in parseMessageContent.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. Messages table — widen content_type, add interactive_reply_id
-- ============================================================

-- Drop & re-add the CHECK constraint to add ’interactive’ as an allowed
-- value. Migration 001 named it `messages_content_type_check` (Postgres
-- default for an inline CHECK on a TEXT column).
ALTER TABLE messages
  DROP CONSTRAINT IF EXISTS messages_content_type_check;

ALTER TABLE messages
  ADD CONSTRAINT messages_content_type_check
  CHECK (content_type IN (
    'text', 'image', 'document', 'audio', 'video',
    'location', 'template', 'interactive'
  ));

-- Reply id of the button / list row the customer tapped. NULL for
-- everything that isn’t an interactive reply. No FK — Meta button ids
-- are arbitrary user-chosen strings, not row references.
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS interactive_reply_id TEXT;

-- ============================================================
-- 2. flows
-- ============================================================
CREATE TABLE IF NOT EXISTS flows (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'archived')),
  trigger_type TEXT NOT NULL
    CHECK (trigger_type IN ('keyword', 'first_inbound_message', 'manual')),
  trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- References `flow_nodes.node_key` (a string, not the UUID). NULL
  -- while the flow is being authored; required before activation
  -- (enforced by the validator, not at the DB level so drafts can save).
  entry_node_id TEXT,
  fallback_policy JSONB NOT NULL DEFAULT
    '{"on_unknown_reply":"reprompt","max_reprompts":2,"on_timeout_hours":24,"on_exhaust":"handoff"}'::jsonb,
  execution_count INTEGER NOT NULL DEFAULT 0,
  last_executed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Active-only lookups dominate the runner’s hot path. Partial index
-- keeps it small even when archived flows accumulate.
CREATE INDEX IF NOT EXISTS idx_flows_active_trigger
  ON flows(user_id, trigger_type)
  WHERE status = 'active';

ALTER TABLE flows ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own flows" ON flows;
CREATE POLICY "Users can manage own flows" ON flows FOR ALL
  USING (auth.uid() = user_id);

-- ============================================================
-- 3. flow_nodes
-- ============================================================
CREATE TABLE IF NOT EXISTS flow_nodes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  flow_id UUID NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
  node_key TEXT NOT NULL,
  node_type TEXT NOT NULL CHECK (node_type IN (
    'start',
    'send_buttons',
    'send_list',
    'send_message',
    'collect_input',
    'condition',
    'set_tag',
    'handoff',
    'http_fetch',
    'end'
  )),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Reserved for the v2 react-flow canvas. v1 list editor leaves both
  -- at 0; carrying the columns now avoids a follow-up migration when
  -- the canvas ships.
  position_x INTEGER NOT NULL DEFAULT 0,
  position_y INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (flow_id, node_key)
);

CREATE INDEX IF NOT EXISTS idx_flow_nodes_flow
  ON flow_nodes(flow_id);

ALTER TABLE flow_nodes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage nodes on their flows" ON flow_nodes;
CREATE POLICY "Users manage nodes on their flows" ON flow_nodes FOR ALL
  USING (EXISTS (
    SELECT 1 FROM flows f
    WHERE f.id = flow_nodes.flow_id
      AND f.user_id = auth.uid()
  ));

-- ============================================================
-- 4. flow_runs
-- ============================================================
CREATE TABLE IF NOT EXISTS flow_runs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  flow_id UUID NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- contact_id intentionally SET NULL on delete (matches the
  -- automation_logs / broadcast_recipients pattern in migration 004):
  -- deleting a contact must not erase the historical audit trail.
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN (
    'active',           -- currently awaiting customer input
    'completed',        -- reached an end node naturally
    'handed_off',       -- ended via a handoff node
    'timed_out',        -- swept by the cron after fallback_policy.on_timeout_hours
    'paused_by_agent',  -- an agent manually replied; flow yielded
    'failed'            -- runner hit an unrecoverable error
  )),
  current_node_key TEXT,
  last_prompt_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  -- Captured collect_input values + http_fetch responses. Interpolated
  -- into downstream node configs at advance time.
  vars JSONB NOT NULL DEFAULT '{}'::jsonb,
  reprompt_count INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_advanced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  end_reason TEXT
);

-- Linchpin of idempotency / concurrency safety. At most one active run
-- per (user_id, contact_id). Two concurrent webhook deliveries each
-- trying to start a run will collide on this index; the second INSERT
-- fails with 23505 and the runner catches & returns consumed:true.
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_run_per_contact
  ON flow_runs(user_id, contact_id)
  WHERE status = 'active';

-- Cron sweep query: "find active runs older than X hours" needs to be
-- index-supported so the sweeper stays cheap as flow volume grows.
CREATE INDEX IF NOT EXISTS idx_flow_runs_active_advanced
  ON flow_runs(last_advanced_at)
  WHERE status = 'active';

-- Detail / history page queries: "list runs for this flow, newest first".
CREATE INDEX IF NOT EXISTS idx_flow_runs_flow_started
  ON flow_runs(flow_id, started_at DESC);

ALTER TABLE flow_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users see own flow runs" ON flow_runs;
CREATE POLICY "Users see own flow runs" ON flow_runs FOR SELECT
  USING (auth.uid() = user_id);

-- The runner uses service_role for all writes; users never INSERT /
-- UPDATE / DELETE flow_runs from the client. Omitting those policies
-- keeps the surface tight (mirrors automation_pending_executions).

-- ============================================================
-- 5. flow_run_events
-- ============================================================
CREATE TABLE IF NOT EXISTS flow_run_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  flow_run_id UUID NOT NULL REFERENCES flow_runs(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'started',
    'node_entered',
    'message_sent',
    'reply_received',
    'fallback_fired',
    'handoff',
    'timeout',
    'error',
    'completed'
  )),
  node_key TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotency check in the runner needs fast lookup by
-- (flow_run_id, event_type, payload->>’meta_message_id’). The runner
-- does the JSONB extraction client-side; index just needs the first
-- two columns to narrow.
CREATE INDEX IF NOT EXISTS idx_flow_run_events_run_type
  ON flow_run_events(flow_run_id, event_type);

-- History viewer: reverse-chronological scan per run.
CREATE INDEX IF NOT EXISTS idx_flow_run_events_run_time
  ON flow_run_events(flow_run_id, created_at DESC);

ALTER TABLE flow_run_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users see events on their runs" ON flow_run_events;
CREATE POLICY "Users see events on their runs" ON flow_run_events FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM flow_runs r
    WHERE r.id = flow_run_events.flow_run_id
      AND r.user_id = auth.uid()
  ));

-- ============================================================
-- 6. updated_at trigger on flows
-- ============================================================
-- Reuses update_updated_at_column() from migration 001. Trigger name
-- matches the convention used on every other table that has one
-- (see migration 001 lines 361-367).
DROP TRIGGER IF EXISTS set_updated_at ON flows;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON flows
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- 7. Realtime publication
-- ============================================================
-- Add flow_runs so the inbox can render "this contact is in flow X at
-- node Y" live as the runner advances. Other flow tables don’t need
-- realtime — the builder reads on demand, the runner is server-side.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'flow_runs'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE flow_runs;
  END IF;
END $$;

-- ############################################################
-- ##  011_profile_beta_features.sql
-- ############################################################

-- ============================================================
-- Per-account beta feature flag column on `profiles`.
--
-- Adds an array of opted-in beta feature keys to each profile row.
-- Currently used to gate the Flows feature (`’flows’`); shape is
-- generic so subsequent betas (e.g. `’ai_replies’`, `’voice_notes’`)
-- can land in this column without another migration.
--
-- Why a per-account flag rather than a global env var:
--   - Self-hosted wacrm instances are multi-user (small teams, shared
--     workspaces). A global flag would force every account on the
--     instance to opt into a not-yet-stable feature simultaneously.
--   - The owner wanted to dogfood the feature on their own account
--     before exposing it to teammates. Flipping a column via
--     Supabase Studio (`UPDATE profiles SET beta_features = ...
--     WHERE user_id = ’<theirs>’`) is the lowest-friction toggle.
--   - DB-managed flags survive env rotation, deploy-restart timing,
--     and (since beta_features is a TEXT[]) extend naturally to
--     additional features without further schema work.
--
-- Default is the empty array, so every existing profile row opts
-- out of every beta feature on apply. NOT NULL keeps callers from
-- having to defend against `beta_features == null` at every site.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS beta_features TEXT[]
    NOT NULL
    DEFAULT ARRAY[]::TEXT[];

-- No new RLS policy needed: the existing `Users can view own profile` /
-- `Users can update own profile` policies (migration 001) already gate
-- access to this column. Server-side reads via service_role bypass RLS
-- as they do for every other column.
--
-- No index needed: the column is read on the login codepath (one row
-- lookup by primary key / user_id, both already indexed) and very
-- rarely written.

-- ############################################################
-- ##  012_flows_increment_counter.sql
-- ############################################################

-- ============================================================
-- 012_flows_increment_counter.sql
--
-- Atomic increment of flows.execution_count + refresh of
-- last_executed_at. Called via PostgREST RPC from the engine.
--
-- Before this, startNewRun did a read-modify-write:
--   UPDATE flows SET execution_count = <cached + 1> WHERE id = ...
-- so two concurrent dispatches (e.g. two webhooks for the same flow
-- starting runs for different contacts in the same second) could both
-- read N and both write N+1, permanently losing one count.
--
-- Mirrors migration 007 for automations — same shape, same security
-- posture. Idempotent: safe to re-run.
-- ============================================================

CREATE OR REPLACE FUNCTION increment_flow_execution_count(p_flow_id UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE flows
  SET
    execution_count = execution_count + 1,
    last_executed_at = NOW()
  WHERE id = p_flow_id;
$$;

-- Only the service role needs to call this (engine uses the
-- service-role client). Explicitly lock anon / authenticated out so
-- an authenticated user can’t juice someone else’s counter via RPC.
REVOKE ALL ON FUNCTION increment_flow_execution_count(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION increment_flow_execution_count(UUID) FROM anon;
REVOKE ALL ON FUNCTION increment_flow_execution_count(UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION increment_flow_execution_count(UUID) TO service_role;

-- ############################################################
-- ##  013_whatsapp_config_phone_number_id_unique.sql
-- ############################################################

-- ============================================================
-- whatsapp_config: enforce one user per phone_number_id
--
-- The webhook routes inbound messages by `phone_number_id` and uses
-- `.single()` to find the owning config row. If two users have saved
-- the same `phone_number_id`, `.single()` errors PGRST116 ("multiple
-- rows returned") and the webhook silently drops every inbound
-- message — see issue #136.
--
-- wacrm is single-tenant per WhatsApp number by design (RLS on
-- conversations / messages is `auth.uid() = user_id`, so another user
-- physically cannot read a conversation routed to a different owner).
-- A UNIQUE constraint at the DB level makes that intent enforceable
-- and stops races between the app-level check and the insert.
--
-- ─── On existing data ───────────────────────────────────────────
-- If duplicates already exist in production, this migration FAILS
-- LOUDLY rather than silently dropping rows. Auto-deduping would
-- destroy user data (encrypted tokens, connection state) — the
-- operator has to choose which user keeps the number. To resolve:
--
--   SELECT phone_number_id, array_agg(user_id) AS owners
--   FROM whatsapp_config
--   GROUP BY phone_number_id
--   HAVING count(*) > 1;
--
-- Then DELETE the duplicate rows you don’t want to keep and re-run
-- migrations.
--
-- Idempotent — safe to run multiple times once the constraint is in
-- place.
-- ============================================================

-- 1. Fail loudly if duplicates exist. Spelling out the conflicting
--    phone_number_id and the user_ids that own it gives the operator
--    a copy-pasteable starting point.
DO $$
DECLARE
  conflict_count INT;
  sample TEXT;
BEGIN
  SELECT count(*) INTO conflict_count
  FROM (
    SELECT phone_number_id
    FROM whatsapp_config
    GROUP BY phone_number_id
    HAVING count(*) > 1
  ) dupes;

  IF conflict_count > 0 THEN
    SELECT string_agg(
      phone_number_id || ' -> [' || array_to_string(owners, ', ') || ']',
      E'\n  '
    )
    INTO sample
    FROM (
      SELECT phone_number_id, array_agg(user_id::text) AS owners
      FROM whatsapp_config
      GROUP BY phone_number_id
      HAVING count(*) > 1
    ) dupe_detail;

    RAISE EXCEPTION
      E'Cannot add UNIQUE(phone_number_id) on whatsapp_config — % phone_number_id value(s) are claimed by more than one user:\n  %\nDelete the duplicate rows you do not want to keep (see migration comment), then re-run migrations.',
      conflict_count,
      sample;
  END IF;
END $$;

-- 2. Add the UNIQUE constraint. PostgreSQL has no "ADD CONSTRAINT IF
--    NOT EXISTS", so guard via pg_constraint.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'whatsapp_config_phone_number_id_key'
      AND conrelid = 'whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_phone_number_id_key
      UNIQUE (phone_number_id);
  END IF;
END $$;

-- ############################################################
-- ##  014_message_templates_meta_integration.sql
-- ############################################################

-- ============================================================
-- message_templates: Meta-integration columns + raw-enum status
--
-- Why this exists:
--   The original schema (001) treated message_templates as a local
--   catalog with a TitleCase status (’Draft’|’Pending’|’Approved’|
--   ’Rejected’). When the sync route imports from Meta, several of
--   Meta’s real statuses (PAUSED, DISABLED, IN_APPEAL, PENDING_REVIEW)
--   got collapsed into the four-bucket TitleCase set — losing
--   information that the upcoming submit / edit / resubmit flows
--   need (e.g. a PAUSED template is recoverable; a DISABLED one is
--   gone for 30 days; an IN_APPEAL one shouldn’t be edited).
--
--   This migration switches `status` to the raw Meta enum and adds
--   the columns the submit/webhook/edit flows need:
--
--     - sample_values    JSONB     {body: string[], header: string[]}
--                                  required by Meta for variable templates
--     - meta_template_id TEXT      Meta’s id once the template is
--                                  submitted; used as hsm_id on edit/delete
--                                  so we scope to a single language
--     - rejection_reason TEXT      surfaced from webhook on REJECTED
--     - quality_score    TEXT      GREEN | YELLOW | RED, from webhook
--     - header_handle    TEXT      from Resumable Upload, for media headers
--     - header_media_url TEXT      URL fallback for media headers (v1 path)
--     - submission_error TEXT      last 4xx from Meta on submit, for retry
--     - last_submitted_at          rate-limit awareness (100 creates/hour)
--
--   Also adds a unique index on (user_id, name, language) so the sync
--   upsert can match on it instead of select-then-insert, and so users
--   can’t create two local rows for the same Meta template variant.
--
--   Buttons CHECK enforces a shape guard (array of objects with a
--   recognised `type`) at the DB level — strict per-type validation
--   lives in the API layer so error messages can be specific.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- 1. New columns. ADD COLUMN IF NOT EXISTS is idempotent.
ALTER TABLE message_templates
  ADD COLUMN IF NOT EXISTS sample_values JSONB,
  ADD COLUMN IF NOT EXISTS meta_template_id TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS quality_score TEXT,
  ADD COLUMN IF NOT EXISTS header_handle TEXT,
  ADD COLUMN IF NOT EXISTS header_media_url TEXT,
  ADD COLUMN IF NOT EXISTS submission_error TEXT,
  ADD COLUMN IF NOT EXISTS last_submitted_at TIMESTAMPTZ;

-- 2. quality_score CHECK — GREEN / YELLOW / RED only (or NULL).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'message_templates_quality_score_check'
      AND conrelid = 'message_templates'::regclass
  ) THEN
    ALTER TABLE message_templates
      ADD CONSTRAINT message_templates_quality_score_check
      CHECK (quality_score IS NULL OR quality_score IN ('GREEN', 'YELLOW', 'RED'));
  END IF;
END $$;

-- 3. status: swap TitleCase enum for raw Meta enum.
--    Order: drop old check → backfill data → add new check → update default.
--    Doing it in this order means rows are momentarily check-free, but
--    the backfill is a single UPDATE so the window is microseconds.
DO $$
BEGIN
  -- Drop the legacy check by introspecting pg_constraint (the original
  -- constraint name from migration 001 is auto-generated; match by
  -- column + table).
  IF EXISTS (
    SELECT 1
    FROM pg_constraint c
    WHERE c.conrelid = 'message_templates'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%Draft%Pending%Approved%Rejected%'
  ) THEN
    EXECUTE (
      SELECT 'ALTER TABLE message_templates DROP CONSTRAINT ' || quote_ident(conname)
      FROM pg_constraint c
      WHERE c.conrelid = 'message_templates'::regclass
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ILIKE '%status%Draft%Pending%Approved%Rejected%'
      LIMIT 1
    );
  END IF;
END $$;

-- Backfill existing rows. Idempotent — already-uppercase rows are no-ops.
UPDATE message_templates SET status = 'DRAFT'    WHERE status = 'Draft';
UPDATE message_templates SET status = 'PENDING'  WHERE status = 'Pending';
UPDATE message_templates SET status = 'APPROVED' WHERE status = 'Approved';
UPDATE message_templates SET status = 'REJECTED' WHERE status = 'Rejected';

-- Add the raw-enum check.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'message_templates_status_meta_check'
      AND conrelid = 'message_templates'::regclass
  ) THEN
    ALTER TABLE message_templates
      ADD CONSTRAINT message_templates_status_meta_check
      CHECK (status IN (
        'DRAFT',
        'PENDING',
        'APPROVED',
        'REJECTED',
        'PAUSED',
        'DISABLED',
        'IN_APPEAL',
        'PENDING_DELETION'
      ));
  END IF;
END $$;

-- New default for fresh inserts.
ALTER TABLE message_templates ALTER COLUMN status SET DEFAULT 'DRAFT';

-- 4. buttons shape guard. Postgres disallows subqueries in CHECK
--    constraints, so we can only assert the outer shape here (is-array
--    + max length). Per-element type validation (recognised `type`
--    values, max counts per type, QUICK_REPLY-vs-CTA exclusivity, URL
--    example required when {{1}} is present) lives in the API
--    validators in src/lib/whatsapp/template-validators.ts — that’s
--    where error messages can be specific to the offending button
--    anyway.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'message_templates_buttons_shape_check'
      AND conrelid = 'message_templates'::regclass
  ) THEN
    ALTER TABLE message_templates
      ADD CONSTRAINT message_templates_buttons_shape_check
      CHECK (
        buttons IS NULL
        OR (
          jsonb_typeof(buttons) = 'array'
          AND jsonb_array_length(buttons) <= 10
        )
      );
  END IF;
END $$;

-- 5. Unique index on (user_id, name, language). Fails loudly on
--    duplicates rather than dropping rows — the operator picks which
--    one to keep (same pattern as migration 013).
DO $$
DECLARE
  dupe_count INT;
  sample TEXT;
BEGIN
  SELECT count(*) INTO dupe_count
  FROM (
    SELECT user_id, name, language
    FROM message_templates
    GROUP BY user_id, name, language
    HAVING count(*) > 1
  ) dupes;

  IF dupe_count > 0 THEN
    SELECT string_agg(
      user_id::text || ' / ' || name || ' / ' || COALESCE(language, '(null)') ||
        ' (' || count || ' rows)',
      E'\n  '
    )
    INTO sample
    FROM (
      SELECT user_id, name, language, count(*) AS count
      FROM message_templates
      GROUP BY user_id, name, language
      HAVING count(*) > 1
    ) dupe_detail;

    RAISE EXCEPTION
      E'Cannot add UNIQUE(user_id, name, language) on message_templates — % duplicate combination(s):\n  %\nDelete the rows you do not want to keep, then re-run migrations.',
      dupe_count, sample;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS message_templates_user_name_language_key
  ON message_templates (user_id, name, language);

-- 6. Lookup index for the webhook handler — incoming events identify
--    templates by (waba_id, meta_template_id). meta_template_id is the
--    discriminator we’ll match on.
CREATE INDEX IF NOT EXISTS idx_message_templates_meta_template_id
  ON message_templates (meta_template_id)
  WHERE meta_template_id IS NOT NULL;

-- ############################################################
-- ##  015_whatsapp_config_registration.sql
-- ############################################################

-- ============================================================
-- whatsapp_config: track Meta Cloud API registration state
--
-- Why this exists:
--   Saving a row to whatsapp_config does NOT make a phone number
--   actually receive webhook events from Meta. Two extra Cloud API
--   calls are required:
--
--     POST /{phone_number_id}/register     — subscribes the number
--                                            with a 2FA PIN, makes
--                                            it routable to OUR app
--     POST /{waba_id}/subscribed_apps      — subscribes the WABA
--                                            (one-time per app, but
--                                            idempotent so we can
--                                            call on every save)
--
--   Until those two complete successfully, Meta routes inbound
--   events to whichever app last registered the number (often the
--   one that did Embedded Signup originally). Symptom: a second
--   wacrm user adds a second number under the same WABA, the UI
--   reports "Connected" because metadata verification succeeds,
--   but Meta’s activity log shows zero events for that number.
--
--   These columns let the UI distinguish "credentials saved" from
--   "actually live" and let users retry registration without
--   re-entering everything.
--
-- Backfill: every column is nullable. Existing rows survive with
-- NULL values; the UI shows them as "registration status unknown —
-- click Verify Registration" and the diagnostic endpoint fills the
-- timestamps on the next probe.
--
-- Idempotent — safe to re-run.
-- ============================================================

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS registered_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS subscribed_apps_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_registration_error TEXT;

-- Index supports the "find all numbers awaiting registration"
-- query a future admin dashboard might want; cheap to maintain.
CREATE INDEX IF NOT EXISTS idx_whatsapp_config_registered_at
  ON whatsapp_config (registered_at)
  WHERE registered_at IS NULL;

-- ############################################################
-- ##  016_flow_media.sql
-- ############################################################

-- ============================================================
-- 016_flow_media.sql
--
-- Adds support for media nodes in conversational flows:
--
--   1. New ’send_media’ value on `flow_nodes.node_type` CHECK
--      constraint. Mirrors the same drop-and-recreate pattern migration
--      010 used to land the original list. The node config lives in
--      JSONB and is shape-checked by the validator + TS types, not the
--      DB.
--
--   2. `flow-media` Supabase Storage bucket where the builder uploads
--      the file the customer will receive. Public bucket so Meta can
--      pull the URL without auth — same trade-off as the avatars
--      bucket (see migration 008). Per-user RLS on writes scopes the
--      bucket so one tenant can’t read/overwrite another’s media.
--
--      Path convention:
--        flow-media/{auth.uid()}/<timestamp>-<basename>.<ext>
--      First path segment must equal auth.uid()::text — same shape
--      migration 008 uses for avatars so the policy code reads the
--      same.
--
--      Size limit 16 MB — Meta’s WhatsApp Cloud API caps documents at
--      100 MB but videos at 16 MB and images at 5 MB; we pick the
--      tightest universal cap that still works for the document case
--      that prompted this feature (PDF invoices / receipts).
--
-- Idempotent — safe to re-run.
-- ============================================================

-- ============================================================
-- 1. flow_nodes.node_type — add ’send_media’
-- ============================================================
ALTER TABLE flow_nodes
  DROP CONSTRAINT IF EXISTS flow_nodes_node_type_check;

ALTER TABLE flow_nodes
  ADD CONSTRAINT flow_nodes_node_type_check
  CHECK (node_type IN (
    'start',
    'send_buttons',
    'send_list',
    'send_message',
    'send_media',
    'collect_input',
    'condition',
    'set_tag',
    'handoff',
    'http_fetch',
    'end'
  ));

-- ============================================================
-- 2. flow-media storage bucket
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'flow-media',
  'flow-media',
  TRUE,
  16777216, -- 16 MB (Meta video cap; documents/images fit under this)
  ARRAY[
    -- Images
    'image/png', 'image/jpeg', 'image/webp',
    -- Videos
    'video/mp4', 'video/3gpp',
    -- Documents
    'application/pdf',
    'application/vnd.ms-powerpoint',
    'application/msword',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Policies live on storage.objects. Same drop-then-create pattern as
-- migration 008 (no CREATE POLICY IF NOT EXISTS in Postgres).
DROP POLICY IF EXISTS "Flow media is publicly readable" ON storage.objects;
CREATE POLICY "Flow media is publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'flow-media');

DROP POLICY IF EXISTS "Users can upload their own flow media" ON storage.objects;
CREATE POLICY "Users can upload their own flow media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'flow-media'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Users can update their own flow media" ON storage.objects;
CREATE POLICY "Users can update their own flow media"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'flow-media'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Users can delete their own flow media" ON storage.objects;
CREATE POLICY "Users can delete their own flow media"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'flow-media'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- ############################################################
-- ##  017_account_sharing.sql
-- ############################################################

-- ============================================================
-- 017_account_sharing.sql — Multi-user accounts (foundation)
--
-- Turns wacrm from single-tenant-per-user into multi-tenant-per-
-- account. Every existing user becomes the sole `owner` of a
-- freshly-created account; every existing row is backfilled with
-- that account’s id. Post-apply behaviour is identical to before
-- *until* a teammate is invited (which lands in later PRs).
--
-- What this migration does
--   1. Introduces `account_role_enum` and tables `accounts` /
--      `account_invitations`.
--   2. Adds an `is_account_member(account_id, min_role)` SECURITY
--      DEFINER helper used by every policy below.
--   3. Adds `account_id` (+ `account_role` on `profiles`) to every
--      table that previously carried a `user_id` FK to auth.users.
--   4. Backfills one account per existing user and propagates
--      `account_id` to every domain row.
--   5. Drops the old `auth.uid() = user_id` policies and replaces
--      them with membership-checked equivalents. Viewers may read;
--      agents+ may write to operational data; admins+ may write to
--      settings-class tables.
--   6. Swaps `whatsapp_config.UNIQUE(user_id)` for
--      `UNIQUE(account_id)` — one WhatsApp number per account.
--   7. Swaps the `flow_runs` "one active run per (user_id, contact)"
--      unique index for `(account_id, contact_id)`.
--   8. Replaces `handle_new_user` so new signups receive a freshly-
--      created personal account *and* the `owner` role atomically.
--
-- What this migration does NOT touch
--   - `profiles.role TEXT` (legacy, unused) stays. Flag for removal
--     in a later cleanup.
--   - The `user_id` columns on domain tables stay too — they still
--     identify "the agent who owns this row" (assignment, audit).
--     They are *no longer* used for tenancy isolation.
--   - Storage buckets (avatars, flow-media) stay user-scoped. A
--     later migration will rescope flow-media to account paths.
--   - No user-facing UI changes — those are gated separately on
--     `profiles.beta_features` containing ’account_sharing’ in the
--     follow-up PRs.
--
-- Idempotent — safe to run multiple times. New columns use
-- IF NOT EXISTS; policies / triggers / indexes are dropped before
-- recreate (Postgres has no CREATE POLICY IF NOT EXISTS).
-- ============================================================

-- ============================================================
-- TYPES
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'account_role_enum') THEN
    CREATE TYPE account_role_enum AS ENUM ('owner', 'admin', 'agent', 'viewer');
  END IF;
END $$;

-- ============================================================
-- ACCOUNTS
-- ============================================================
CREATE TABLE IF NOT EXISTS accounts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  -- owner_user_id is denormalised for fast "is this user the owner of
  -- their account" reads and for the one-account-per-user invariant
  -- below. The source of truth for membership is profiles.account_id.
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One account per user (the locked design decision — single
-- membership). Drops automatically if we ever relax to many-to-many.
CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_one_per_owner
  ON accounts(owner_user_id);

ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON accounts;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- ACCOUNT_INVITATIONS
--
-- One row per outstanding invite link. We store `token_hash` (SHA-
-- 256) rather than the raw token so a leaked DB snapshot doesn’t
-- yield a usable invite. The plaintext token is returned exactly
-- once by the POST endpoint at creation time and never persisted.
-- ============================================================
CREATE TABLE IF NOT EXISTS account_invitations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  role account_role_enum NOT NULL CHECK (role <> 'owner'),
  created_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  accepted_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_account_invitations_account_pending
  ON account_invitations(account_id, expires_at)
  WHERE accepted_at IS NULL;

ALTER TABLE account_invitations ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- PROFILE EXTENSION
--
-- account_role lives on profiles (not a separate memberships table)
-- because the design is one-account-per-user; this keeps reads cheap
-- (one row, already loaded by the auth hook).
--
-- Added BEFORE the is_account_member helper below because LANGUAGE
-- sql functions resolve column references at CREATE time (unlike
-- plpgsql, which defers to call time).
-- ============================================================
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS account_role account_role_enum;

CREATE INDEX IF NOT EXISTS idx_profiles_account_role
  ON profiles(account_id, account_role);

-- ============================================================
-- MEMBERSHIP HELPER
--
-- SECURITY DEFINER so the policy body can read `profiles` without
-- recursive RLS evaluation. Returns true iff `auth.uid()` is a
-- member of `target_account_id` with at least `min_role`.
--
-- Role hierarchy: owner > admin > agent > viewer.
-- ============================================================
CREATE OR REPLACE FUNCTION is_account_member(
  target_account_id UUID,
  min_role account_role_enum DEFAULT 'viewer'
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND CASE p.account_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
        >=
          CASE min_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
  );
$$;

ALTER FUNCTION is_account_member(UUID, account_role_enum) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION is_account_member(UUID, account_role_enum) TO authenticated, service_role;

-- ============================================================
-- ADD account_id TO EVERY PARENT TENANT TABLE
--
-- Nullable for now — backfill runs below, then NOT NULL applied at
-- the end. Indexes too: every "list mine" query becomes "list my
-- account’s", so account_id is the new hot lookup key.
-- ============================================================
ALTER TABLE contacts                       ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE tags                           ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE custom_fields                  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE contact_notes                  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE conversations                  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE whatsapp_config                ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE message_templates              ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE pipelines                      ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE deals                          ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE broadcasts                     ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE automations                    ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE automation_logs                ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE automation_pending_executions  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE flows                          ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE flow_runs                      ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;

-- ============================================================
-- BACKFILL
--
-- Order is load-bearing:
--   0. Heal orphaned auth.users that never got a profile row.
--   1. Create one account per existing profile (the existing user
--      is the owner).
--   2. Stamp profile.account_id / account_role from the row above.
--   3. Propagate account_id to every domain table via the profile.
--   4. Apply NOT NULL on every account_id column.
--
-- Wrapped in a DO block so a partially-applied migration (e.g.
-- accounts already exist but propagation didn’t finish) re-converges
-- on re-run rather than duplicating accounts.
-- ============================================================
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'contacts', 'tags', 'custom_fields', 'contact_notes',
    'conversations', 'whatsapp_config', 'message_templates',
    'pipelines', 'deals', 'broadcasts',
    'automations', 'automation_logs', 'automation_pending_executions',
    'flows', 'flow_runs'
  ];
BEGIN
  -- (0) Heal orphaned users. The pre-017 signup trigger (migration
  -- 001) inserted the profile inside an `EXCEPTION WHEN OTHERS ...
  -- RAISE WARNING; RETURN NEW` block, so a signup could leave an
  -- auth.users row with no matching profiles row. Those orphans would
  -- be skipped by step (1) below, get no account, and — if they own
  -- any domain rows (pre-017 RLS only required auth.uid() = user_id,
  -- not a profile) — leave account_id NULL and abort the SET NOT NULL
  -- step. Backfilling the missing profile first keys the whole backfill
  -- off auth.users instead of profiles, so every authenticated user is
  -- migrated and no domain row can be left without an account.
  -- full_name / email are NOT NULL on profiles, hence the COALESCE.
  INSERT INTO public.profiles (user_id, full_name, email)
  SELECT u.id,
         COALESCE(u.raw_user_meta_data->>'full_name', ''),
         COALESCE(u.email, '')
  FROM auth.users u
  WHERE NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.user_id = u.id
  );

  -- (1) Create one account per existing profile whose user does not
  -- yet own one. Idempotent: skips users that already have an account.
  INSERT INTO accounts (name, owner_user_id)
  SELECT COALESCE(NULLIF(p.full_name, ''), p.email, 'My account'),
         p.user_id
  FROM profiles p
  WHERE NOT EXISTS (
    SELECT 1 FROM accounts a WHERE a.owner_user_id = p.user_id
  );

  -- (2) Stamp profile.account_id / account_role for every profile that
  -- hasn’t been linked yet.
  UPDATE profiles p
  SET account_id   = a.id,
      account_role = 'owner'
  FROM accounts a
  WHERE a.owner_user_id = p.user_id
    AND p.account_id IS NULL;

  -- (3) Propagate account_id to every domain table. Uses the row’s
  -- existing user_id → profiles.user_id → profiles.account_id chain.
  -- Only updates rows where account_id IS NULL so a re-run is cheap.
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format($f$
      UPDATE %I t
      SET account_id = p.account_id
      FROM profiles p
      WHERE t.user_id = p.user_id
        AND t.account_id IS NULL
    $f$, v_table);
  END LOOP;
END $$;

-- (4) NOT NULL — split out from the DO block so DDL changes happen
-- at the top transactional level. Idempotent: NOT NULL on an
-- already-NOT NULL column is a no-op error-free.
ALTER TABLE profiles                       ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE profiles                       ALTER COLUMN account_role SET NOT NULL;
ALTER TABLE contacts                       ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE tags                           ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE custom_fields                  ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE contact_notes                  ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE conversations                  ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE whatsapp_config                ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE message_templates              ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE pipelines                      ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE deals                          ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE broadcasts                     ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE automations                    ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE automation_logs                ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE automation_pending_executions  ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE flows                          ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE flow_runs                      ALTER COLUMN account_id   SET NOT NULL;

-- ============================================================
-- INDEXES ON account_id (every parent — these are the new hot keys)
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_contacts_account                ON contacts(account_id);
CREATE INDEX IF NOT EXISTS idx_tags_account                    ON tags(account_id);
CREATE INDEX IF NOT EXISTS idx_custom_fields_account           ON custom_fields(account_id);
CREATE INDEX IF NOT EXISTS idx_contact_notes_account           ON contact_notes(account_id);
CREATE INDEX IF NOT EXISTS idx_conversations_account           ON conversations(account_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_config_account         ON whatsapp_config(account_id);
CREATE INDEX IF NOT EXISTS idx_message_templates_account       ON message_templates(account_id);
CREATE INDEX IF NOT EXISTS idx_pipelines_account               ON pipelines(account_id);
CREATE INDEX IF NOT EXISTS idx_deals_account                   ON deals(account_id);
CREATE INDEX IF NOT EXISTS idx_broadcasts_account              ON broadcasts(account_id);
CREATE INDEX IF NOT EXISTS idx_automations_account             ON automations(account_id);
CREATE INDEX IF NOT EXISTS idx_automation_logs_account         ON automation_logs(account_id);
CREATE INDEX IF NOT EXISTS idx_automation_pending_account      ON automation_pending_executions(account_id);
CREATE INDEX IF NOT EXISTS idx_flows_account                   ON flows(account_id);
CREATE INDEX IF NOT EXISTS idx_flow_runs_account               ON flow_runs(account_id);

-- ============================================================
-- whatsapp_config: one WhatsApp number per ACCOUNT
--
-- Was UNIQUE(user_id). Same number cannot be configured by two
-- accounts; same account cannot register two numbers. If multi-
-- number-per-account is ever wanted, drop the unique and add a
-- "primary" boolean.
-- ============================================================
ALTER TABLE whatsapp_config DROP CONSTRAINT IF EXISTS whatsapp_config_user_id_key;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_config_account_id_key'
  ) THEN
    ALTER TABLE whatsapp_config ADD CONSTRAINT whatsapp_config_account_id_key UNIQUE (account_id);
  END IF;
END $$;

-- ============================================================
-- flow_runs: idempotency key swaps to (account_id, contact_id)
--
-- The "at most one active run per contact" invariant is per-account
-- now — two accounts that happen to share a contact phone number
-- must be able to run their own flows independently.
-- ============================================================
DROP INDEX IF EXISTS idx_one_active_run_per_contact;
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_run_per_contact
  ON flow_runs(account_id, contact_id)
  WHERE status = 'active';

-- ============================================================
-- RLS REWRITE — PARENT TABLES
--
-- Replaces every `auth.uid() = user_id` policy with the membership
-- check. Three policy tiers:
--   - viewer    : SELECT  (read-only)
--   - agent+    : SELECT + INSERT/UPDATE/DELETE (operational data)
--   - admin+    : same  + write paths on settings-class tables
--
-- The legacy `user_id` column stays on every row (still useful for
-- assignment + audit) but is no longer consulted for isolation.
-- ============================================================

-- Make the RLS rewrite re-runnable. CREATE POLICY has no IF NOT EXISTS
-- form, and the DROP statements below only name the *legacy* policies —
-- the new ones (contacts_select, …) would error with 42710 "policy
-- already exists" on a second run. 017 owns every policy on these tables
-- (no later migration adds others), so drop them all first, then the
-- CREATEs below re-establish the full set.
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname, tablename
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = ANY (ARRAY[
        'contacts', 'tags', 'custom_fields', 'contact_notes',
        'conversations', 'whatsapp_config', 'message_templates',
        'pipelines', 'deals', 'broadcasts', 'automations',
        'automation_logs', 'flows', 'flow_runs', 'contact_tags',
        'contact_custom_values', 'messages', 'pipeline_stages',
        'broadcast_recipients', 'automation_steps', 'flow_nodes',
        'flow_run_events', 'message_reactions', 'profiles',
        'accounts', 'account_invitations'
      ])
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;
END $$;

-- ---- contacts ---------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own contacts" ON contacts;
CREATE POLICY contacts_select ON contacts FOR SELECT USING (is_account_member(account_id));
CREATE POLICY contacts_insert ON contacts FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY contacts_update ON contacts FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY contacts_delete ON contacts FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- tags (settings-class) -------------------------------------
DROP POLICY IF EXISTS "Users can manage own tags" ON tags;
CREATE POLICY tags_select ON tags FOR SELECT USING (is_account_member(account_id));
CREATE POLICY tags_insert ON tags FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY tags_update ON tags FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY tags_delete ON tags FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- custom_fields (settings-class) ----------------------------
DROP POLICY IF EXISTS "Users can manage own custom fields" ON custom_fields;
CREATE POLICY custom_fields_select ON custom_fields FOR SELECT USING (is_account_member(account_id));
CREATE POLICY custom_fields_insert ON custom_fields FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY custom_fields_update ON custom_fields FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY custom_fields_delete ON custom_fields FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- contact_notes ---------------------------------------------
DROP POLICY IF EXISTS "Users can manage own notes" ON contact_notes;
CREATE POLICY contact_notes_select ON contact_notes FOR SELECT USING (is_account_member(account_id));
CREATE POLICY contact_notes_insert ON contact_notes FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY contact_notes_update ON contact_notes FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY contact_notes_delete ON contact_notes FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- conversations ---------------------------------------------
DROP POLICY IF EXISTS "Users can manage own conversations" ON conversations;
CREATE POLICY conversations_select ON conversations FOR SELECT USING (is_account_member(account_id));
CREATE POLICY conversations_insert ON conversations FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY conversations_update ON conversations FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY conversations_delete ON conversations FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- whatsapp_config (settings-class) --------------------------
DROP POLICY IF EXISTS "Users can manage own config" ON whatsapp_config;
CREATE POLICY whatsapp_config_select ON whatsapp_config FOR SELECT USING (is_account_member(account_id));
CREATE POLICY whatsapp_config_insert ON whatsapp_config FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY whatsapp_config_update ON whatsapp_config FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY whatsapp_config_delete ON whatsapp_config FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- message_templates (settings-class) ------------------------
DROP POLICY IF EXISTS "Users can manage own templates" ON message_templates;
CREATE POLICY message_templates_select ON message_templates FOR SELECT USING (is_account_member(account_id));
CREATE POLICY message_templates_insert ON message_templates FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY message_templates_update ON message_templates FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY message_templates_delete ON message_templates FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- pipelines (settings-class) --------------------------------
DROP POLICY IF EXISTS "Users can manage own pipelines" ON pipelines;
CREATE POLICY pipelines_select ON pipelines FOR SELECT USING (is_account_member(account_id));
CREATE POLICY pipelines_insert ON pipelines FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY pipelines_update ON pipelines FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY pipelines_delete ON pipelines FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- deals ------------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own deals" ON deals;
CREATE POLICY deals_select ON deals FOR SELECT USING (is_account_member(account_id));
CREATE POLICY deals_insert ON deals FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY deals_update ON deals FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY deals_delete ON deals FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- broadcasts -------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own broadcasts" ON broadcasts;
CREATE POLICY broadcasts_select ON broadcasts FOR SELECT USING (is_account_member(account_id));
CREATE POLICY broadcasts_insert ON broadcasts FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY broadcasts_update ON broadcasts FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY broadcasts_delete ON broadcasts FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- automations ------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own automations" ON automations;
CREATE POLICY automations_select ON automations FOR SELECT USING (is_account_member(account_id));
CREATE POLICY automations_insert ON automations FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY automations_update ON automations FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY automations_delete ON automations FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- automation_logs -------------------------------------------
DROP POLICY IF EXISTS "Users can view own automation logs" ON automation_logs;
CREATE POLICY automation_logs_select ON automation_logs FOR SELECT USING (is_account_member(account_id));
-- Service role inserts logs; no INSERT/UPDATE/DELETE policy for clients.

-- ---- automation_pending_executions -----------------------------
-- Service-role only (no client policies). Account_id is on the row
-- for consistency and so the cron can route account-scoped queries.

-- ---- flows ------------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own flows" ON flows;
CREATE POLICY flows_select ON flows FOR SELECT USING (is_account_member(account_id));
CREATE POLICY flows_insert ON flows FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY flows_update ON flows FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY flows_delete ON flows FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- flow_runs --------------------------------------------------
DROP POLICY IF EXISTS "Users see own flow runs" ON flow_runs;
CREATE POLICY flow_runs_select ON flow_runs FOR SELECT USING (is_account_member(account_id));
-- Service-role driven; no client INSERT/UPDATE/DELETE.

-- ============================================================
-- RLS REWRITE — CHILD TABLES (parent-join semantics)
-- ============================================================

-- ---- contact_tags ----------------------------------------------
DROP POLICY IF EXISTS "Users can manage contact tags" ON contact_tags;
CREATE POLICY contact_tags_select ON contact_tags FOR SELECT USING (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id))
);
CREATE POLICY contact_tags_modify ON contact_tags FOR ALL USING (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id, 'agent'))
);

-- ---- contact_custom_values -------------------------------------
DROP POLICY IF EXISTS "Users can manage custom values" ON contact_custom_values;
CREATE POLICY contact_custom_values_select ON contact_custom_values FOR SELECT USING (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_custom_values.contact_id AND is_account_member(c.account_id))
);
CREATE POLICY contact_custom_values_modify ON contact_custom_values FOR ALL USING (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_custom_values.contact_id AND is_account_member(c.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_custom_values.contact_id AND is_account_member(c.account_id, 'agent'))
);

-- ---- messages --------------------------------------------------
DROP POLICY IF EXISTS "Users can view own messages" ON messages;
DROP POLICY IF EXISTS "Service role can insert messages" ON messages;
CREATE POLICY messages_select ON messages FOR SELECT USING (
  EXISTS (SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id AND is_account_member(c.account_id))
);
CREATE POLICY messages_modify ON messages FOR ALL USING (
  EXISTS (SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id AND is_account_member(c.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id AND is_account_member(c.account_id, 'agent'))
);
-- Service-role webhook inserts (Meta deliveries) bypass RLS as before.

-- ---- pipeline_stages -------------------------------------------
DROP POLICY IF EXISTS "Users can manage pipeline stages" ON pipeline_stages;
CREATE POLICY pipeline_stages_select ON pipeline_stages FOR SELECT USING (
  EXISTS (SELECT 1 FROM pipelines p WHERE p.id = pipeline_stages.pipeline_id AND is_account_member(p.account_id))
);
CREATE POLICY pipeline_stages_modify ON pipeline_stages FOR ALL USING (
  EXISTS (SELECT 1 FROM pipelines p WHERE p.id = pipeline_stages.pipeline_id AND is_account_member(p.account_id, 'admin'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM pipelines p WHERE p.id = pipeline_stages.pipeline_id AND is_account_member(p.account_id, 'admin'))
);

-- ---- broadcast_recipients --------------------------------------
DROP POLICY IF EXISTS "Users can manage broadcast recipients" ON broadcast_recipients;
CREATE POLICY broadcast_recipients_select ON broadcast_recipients FOR SELECT USING (
  EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id))
);
CREATE POLICY broadcast_recipients_modify ON broadcast_recipients FOR ALL USING (
  EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id, 'agent'))
);

-- ---- automation_steps ------------------------------------------
DROP POLICY IF EXISTS "Users can manage steps of own automations" ON automation_steps;
CREATE POLICY automation_steps_select ON automation_steps FOR SELECT USING (
  EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id))
);
CREATE POLICY automation_steps_modify ON automation_steps FOR ALL USING (
  EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id, 'agent'))
);

-- ---- flow_nodes ------------------------------------------------
DROP POLICY IF EXISTS "Users manage nodes on their flows" ON flow_nodes;
CREATE POLICY flow_nodes_select ON flow_nodes FOR SELECT USING (
  EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id))
);
CREATE POLICY flow_nodes_modify ON flow_nodes FOR ALL USING (
  EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id, 'agent'))
);

-- ---- flow_run_events -------------------------------------------
DROP POLICY IF EXISTS "Users see events on their runs" ON flow_run_events;
CREATE POLICY flow_run_events_select ON flow_run_events FOR SELECT USING (
  EXISTS (SELECT 1 FROM flow_runs r WHERE r.id = flow_run_events.flow_run_id AND is_account_member(r.account_id))
);

-- ---- message_reactions -----------------------------------------
DROP POLICY IF EXISTS "Users see reactions on their conversations" ON message_reactions;
DROP POLICY IF EXISTS "Users insert reactions on their conversations" ON message_reactions;
DROP POLICY IF EXISTS "Users delete their own agent reactions" ON message_reactions;
DROP POLICY IF EXISTS "Users update their own agent reactions" ON message_reactions;
CREATE POLICY message_reactions_select ON message_reactions FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id
      AND is_account_member(c.account_id)
  )
);
CREATE POLICY message_reactions_modify ON message_reactions FOR ALL USING (
  EXISTS (
    SELECT 1 FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id
      AND is_account_member(c.account_id, 'agent')
  )
) WITH CHECK (
  EXISTS (
    SELECT 1 FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id
      AND is_account_member(c.account_id, 'agent')
  )
);

-- ============================================================
-- RLS — PROFILES (revised)
--
-- A profile row is readable by every member of its account so the
-- Members tab can render. It is only writable by the row’s own
-- user (so an admin cannot edit a teammate’s name/avatar — that’s
-- the teammate’s own settings). Role changes happen via the
-- separate /api/account/members endpoint (admin-only, server-side).
-- ============================================================
DROP POLICY IF EXISTS "Users can view own profile" ON profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON profiles;
CREATE POLICY profiles_select ON profiles FOR SELECT
  USING (auth.uid() = user_id OR is_account_member(account_id));
CREATE POLICY profiles_update ON profiles FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
CREATE POLICY profiles_insert ON profiles FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- ============================================================
-- RLS — ACCOUNTS & ACCOUNT_INVITATIONS
--
-- accounts: members read; admins+ update; nobody inserts via
-- client (the signup trigger / redeem RPC own creation).
-- invitations: admins+ full control; everyone else has no
-- visibility. The /api/invitations/[token]/peek endpoint uses the
-- service role to look up by token_hash anonymously.
-- ============================================================
DROP POLICY IF EXISTS accounts_select ON accounts;
DROP POLICY IF EXISTS accounts_update ON accounts;
CREATE POLICY accounts_select ON accounts FOR SELECT
  USING (is_account_member(id));
CREATE POLICY accounts_update ON accounts FOR UPDATE
  USING (is_account_member(id, 'admin'))
  WITH CHECK (is_account_member(id, 'admin'));

DROP POLICY IF EXISTS account_invitations_select ON account_invitations;
DROP POLICY IF EXISTS account_invitations_modify ON account_invitations;
CREATE POLICY account_invitations_select ON account_invitations FOR SELECT
  USING (is_account_member(account_id, 'admin'));
CREATE POLICY account_invitations_modify ON account_invitations FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- ============================================================
-- SIGNUP TRIGGER — replace to also create a personal account
--
-- Every new auth.users row now produces:
--   - a fresh `accounts` row owned by them
--   - a `profiles` row linked to that account with role = ’owner’
--
-- The invite-redemption RPC (later PR) will reassign profile.account_id
-- to the inviter’s account and delete the orphan personal account if
-- it’s still empty.
-- ============================================================
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP FUNCTION IF EXISTS public.handle_new_user();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name TEXT;
  v_account_id UUID;
BEGIN
  v_full_name := COALESCE(NEW.raw_user_meta_data->>'full_name', '');

  INSERT INTO public.accounts (name, owner_user_id)
  VALUES (COALESCE(NULLIF(v_full_name, ''), NEW.email, 'My account'), NEW.id)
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

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ############################################################
-- ##  018_account_member_rpcs.sql
-- ############################################################

-- ============================================================
-- 018_account_member_rpcs.sql — RPCs for member management
--
-- Why RPCs and not direct UPDATEs from the client
--
--   The `profiles_update` RLS policy from migration 017 only
--   allows a user to update their *own* profile row. That is
--   correct for self-service edits (name, avatar) but it would
--   block an admin from changing a teammate’s role or moving
--   a removed member to a fresh personal account.
--
--   These three SECURITY DEFINER functions are the supervised
--   escape hatches: they bypass RLS to do exactly the writes the
--   matching API route needs, but every function self-checks the
--   caller’s authority via `auth.uid()` first, so the privilege
--   bypass is scoped tightly.
--
-- Error contract
--
--   All functions raise Postgres exceptions with these SQLSTATEs:
--     42501 ("insufficient_privilege") — forbidden
--     22023 ("invalid_parameter_value") — bad input / 400
--   The `toErrorResponse` helper on the API side maps each to
--   the right HTTP status, with the RAISE message surfaced to
--   the caller.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- set_member_role(p_user_id, p_new_role)
--
-- Admin+ changes another member’s role within the caller’s
-- account. Cannot promote to / demote from ’owner’ (that is the
-- transfer endpoint). Cannot target self.
-- ============================================================
CREATE OR REPLACE FUNCTION public.set_member_role(
  p_user_id UUID,
  p_new_role account_role_enum
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  -- Caller must be authenticated.
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  -- Resolve caller’s account + role.
  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  -- Caller must be admin+.
  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  -- Can’t change own role via this endpoint.
  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  -- Resolve target.
  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  -- Target must be in caller’s account.
  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  -- Owner role changes go through transfer_account_ownership.
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to demote an owner'
      USING ERRCODE = '22023';
  END IF;
  IF p_new_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to promote to owner'
      USING ERRCODE = '22023';
  END IF;

  UPDATE profiles
  SET account_role = p_new_role
  WHERE user_id = p_user_id;
END;
$$;

ALTER FUNCTION public.set_member_role(UUID, account_role_enum) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_member_role(UUID, account_role_enum) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_member_role(UUID, account_role_enum) TO authenticated;

-- ============================================================
-- remove_account_member(p_user_id)
--
-- Admin+ removes another member from the caller’s account. The
-- removed user is NOT deleted from auth.users — they keep their
-- login. Instead, a fresh personal account is created on the fly
-- and their profile is reassigned to it as ’owner’. This is the
-- mirror image of the signup trigger: the user effectively
-- "starts over" with an empty account, free to invite their own
-- teammates if they want.
--
-- Cannot target the owner. Cannot target self.
-- ============================================================
CREATE OR REPLACE FUNCTION public.remove_account_member(
  p_user_id UUID
) RETURNS UUID  -- the new personal account id
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Cannot remove the account owner; transfer ownership first'
      USING ERRCODE = '22023';
  END IF;

  -- Spin up a fresh personal account for the removed user. Mirror
  -- of handle_new_user’s logic — keep them whole, just relocated.
  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

ALTER FUNCTION public.remove_account_member(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.remove_account_member(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_account_member(UUID) TO authenticated;

-- ============================================================
-- transfer_account_ownership(p_new_owner_user_id)
--
-- Owner only. Atomically:
--   - demotes the current owner to ’admin’
--   - promotes the target to ’owner’
--   - updates accounts.owner_user_id
--
-- Both writes happen in the same statement-level transaction.
-- ============================================================
CREATE OR REPLACE FUNCTION public.transfer_account_ownership(
  p_new_owner_user_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'Only the account owner can transfer ownership'
      USING ERRCODE = '42501';
  END IF;

  IF p_new_owner_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You are already the owner'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_new_owner_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  -- Demote current owner first so the temporary state where the
  -- account has zero owners is never visible — both writes happen
  -- in the same function transaction.
  UPDATE profiles SET account_role = 'admin'
  WHERE user_id = auth.uid();

  UPDATE profiles SET account_role = 'owner'
  WHERE user_id = p_new_owner_user_id;

  UPDATE accounts SET owner_user_id = p_new_owner_user_id
  WHERE id = v_caller_account_id;
END;
$$;

ALTER FUNCTION public.transfer_account_ownership(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.transfer_account_ownership(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transfer_account_ownership(UUID) TO authenticated;

-- ############################################################
-- ##  019_invitation_rpcs.sql
-- ############################################################

-- ============================================================
-- 019_invitation_rpcs.sql — peek + redeem invitation RPCs
--
-- The third and last server-side migration in the multi-user
-- accounts series. Both functions are SECURITY DEFINER for the
-- same reason as the member RPCs in 018: the writes they need to
-- do (or, for peek, the reads) cross RLS boundaries that the
-- regular client policies (correctly) deny.
--
-- peek_invitation   — anonymous read. The /join/<token> page
--   calls this to render "You’re being invited to <Account> as
--   <Role>" before the visitor signs in. Returns a uniform
--   `{ ok, reason?, account_name?, role?, expires_at? }` JSON
--   so the API route doesn’t have to interpret error rows.
--
-- redeem_invitation — authenticated. Atomically moves the caller
--   from their just-created personal account to the inviter’s
--   account, cleans up the orphan personal account, and stamps
--   the invitation accepted. Refuses if the caller’s current
--   account holds any domain data (to avoid silent data loss).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- peek_invitation(p_token_hash text)
--
-- Anonymous read by token hash. The plaintext token never
-- reaches the DB; the route handler hashes it first.
--
-- Returns a JSON object with one of two shapes:
--   { "ok": true,  "account_name": "...", "role": "...",
--     "expires_at": "2026-..." }
--   { "ok": false, "reason": "not_found" | "expired" | "used" }
--
-- We could collapse all three failure cases to "not_found" to
-- harden against enumeration, but the join page needs the
-- distinction for UX ("This invite has expired — ask <name>
-- for a new one"). Tokens carry 256 bits of entropy, so the
-- enumeration risk is theoretical; rate-limiting the route on
-- the IP layer adds belt-and-braces.
-- ============================================================
CREATE OR REPLACE FUNCTION public.peek_invitation(
  p_token_hash TEXT
) RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv account_invitations%ROWTYPE;
  v_account_name TEXT;
BEGIN
  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash;

  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'reason', 'not_found');
  END IF;

  IF v_inv.accepted_at IS NOT NULL THEN
    RETURN json_build_object('ok', false, 'reason', 'used');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    RETURN json_build_object('ok', false, 'reason', 'expired');
  END IF;

  SELECT name INTO v_account_name
  FROM accounts
  WHERE id = v_inv.account_id;

  RETURN json_build_object(
    'ok', true,
    'account_name', v_account_name,
    'role', v_inv.role,
    'expires_at', v_inv.expires_at
  );
END;
$$;

ALTER FUNCTION public.peek_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.peek_invitation(TEXT) FROM PUBLIC;
-- `anon` so the /join/<token> page can call this before the user
-- signs in; `authenticated` so the same page works when already
-- signed in (e.g. existing user clicks a forwarded link).
GRANT EXECUTE ON FUNCTION public.peek_invitation(TEXT) TO anon, authenticated;

-- ============================================================
-- redeem_invitation(p_token_hash text)
--
-- Authenticated. The caller’s auth.uid() is used both to scope
-- the move ("which profile am I editing?") and as the safety
-- check ("do you have any data we’d lose?").
--
-- Refusal codes (SQLSTATE):
--   22023 — invite invalid (not_found / used / expired)
--   42501 — caller not authenticated
--   23505 — caller’s account has data (would be lost by joining)
--           NOTE: we reuse Postgres’s "unique_violation" code here
--           rather than invent a custom SQLSTATE because there’s
--           no proper standard SQLSTATE for "conflict"; the route
--           handler maps it to HTTP 409.
--
-- Order of operations
--   1. Lock the invite row (FOR UPDATE) so two concurrent redeems
--      of the same token can’t both succeed.
--   2. Read caller’s current account_id.
--   3. Verify caller is the sole owner of their current account
--      AND that the account has zero domain rows. (If the caller
--      already joined someone else’s account once, their
--      profile.account_id points there, not to a personal account
--      they own — that case fails the "is owner" check and
--      surfaces as 23505.)
--   4. Move profile.account_id + account_role to invite’s.
--   5. Mark invitation accepted (token_hash stays, so the same
--      token can’t be re-used).
--   6. Delete the old personal account. The ON DELETE CASCADE on
--      `accounts(id) ← profiles.account_id` would normally try to
--      delete the caller’s profile too, but step 4 already moved
--      them to the new account, so the cascade is a no-op.
-- ============================================================
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID  -- the joined account_id
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  -- Caller’s current account + its owner.
  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id;

  IF v_old_account_id IS NULL THEN
    -- Defensive — every authenticated user has a profile post-017.
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  -- Edge case: the inviter sent themselves a link, or the
  -- caller is somehow already in the inviter’s account.
  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  -- Safety: the caller must be the SOLE OWNER of their current
  -- account (i.e. their fresh personal account from signup or a
  -- prior removal). Any other state means they’re either:
  --   - a member of another shared account (joining a second
  --     would silently orphan their access to the first), or
  --   - the owner of an account with teammates (they’d abandon
  --     their team to join the inviter’s).
  -- Either way, the safe answer is "make a different login".
  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Belt: even if they own their account, refuse if it has any
  -- domain data — joining would orphan their contacts, deals,
  -- broadcasts, automations, flows, templates, etc.
  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Move the profile first so the cascade-on-delete of the old
  -- account doesn’t try to nuke this user’s profile too.
  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  -- Clean up the orphan personal account. Empty by the checks
  -- above, so this is purely housekeeping — no cascades fire
  -- because no other rows reference it.
  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;

-- ############################################################
-- ##  020_account_sharing_followups.sql
-- ############################################################

-- ============================================================
-- 020_account_sharing_followups.sql — review-board fixes for
-- the multi-user accounts series (#167-#177).
--
-- Two concerns this migration addresses:
--
--   1. Engine dispatch indexes — the per-inbound automations and
--      flows lookups now scope by `account_id + trigger_type/status
--      + is_active/status=’active’`. The pre-017 partial indexes
--      (`idx_automations_active_trigger`, no flows equivalent) were
--      account-blind. For shared accounts with 100+ teammates each
--      authoring rules, the planner ends up post-filtering by
--      account_id. Composite partial indexes drop the post-filter
--      cost to zero on the hot path.
--
--   2. Flow-media storage scoping — migration 016 created the
--      `flow-media` bucket with per-user RLS policies keyed on
--      `auth.uid() = path[0]`. After the multi-user move, flows
--      are account-scoped but the storage paths remained user-
--      scoped: an agent who left the account would orphan every
--      flow node referencing media they had uploaded. This
--      migration switches the write policies to account-scoped
--      paths (`account-<account_id>/...`) while leaving the
--      legacy `<auth.uid()>/...` paths writable by their original
--      uploader for backward compatibility. The bucket is public,
--      so reads are unchanged.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- COMPOSITE INDEXES — engine dispatch hot path
-- ============================================================

-- `runAutomationsForTrigger` queries
--   automations WHERE account_id = X AND trigger_type = Y AND is_active = TRUE
-- Migration 006 added a partial index on (trigger_type) WHERE is_active.
-- Composite + partial index lets the planner answer all three predicates
-- from one index lookup. The existing partial index can stay as belt-and-
-- braces for any code path that filters only by trigger_type.
CREATE INDEX IF NOT EXISTS idx_automations_account_active_trigger
  ON automations(account_id, trigger_type)
  WHERE is_active = TRUE;

-- `findEntryFlow` queries
--   flows WHERE account_id = X AND status = ’active’
-- Migration 017 only added `idx_flows_account`; this partial composite
-- is tuned for the engine’s lookup and skips archived/draft rows.
CREATE INDEX IF NOT EXISTS idx_flows_account_active
  ON flows(account_id)
  WHERE status = 'active';

-- ============================================================
-- FLOW-MEDIA STORAGE — account-scoped writes
--
-- New path convention: `account-<uuid>/<timestamp>-<base>.<ext>`
-- Legacy path convention: `<uuid>/<timestamp>-<base>.<ext>` (where
-- the uuid is auth.uid() — preserved for back-compat).
--
-- Reads stay public (the bucket is public so Meta can fetch media
-- URLs without credentials). Only the write policies change.
--
-- Drop existing per-user policies and replace with account-aware
-- ones that accept either path convention.
-- ============================================================
DROP POLICY IF EXISTS "Users can upload their own flow media" ON storage.objects;
DROP POLICY IF EXISTS "Users can update their own flow media" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete their own flow media" ON storage.objects;

DROP POLICY IF EXISTS "Members can upload flow media" ON storage.objects;
CREATE POLICY "Members can upload flow media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'flow-media'
    AND (
      -- New: any account member uploading under their account’s folder.
      -- `’account-’ || account_id` is how we namespace the folder, so
      -- two accounts that happen to be in the same Supabase project
      -- can never accidentally collide.
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      -- Legacy: the original uploader keeps write access to files they
      -- already uploaded under the pre-020 path convention.
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can update flow media" ON storage.objects;
CREATE POLICY "Members can update flow media"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can delete flow media" ON storage.objects;
CREATE POLICY "Members can delete flow media"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

-- Public read policy from 016 stays as-is; reads cross both path
-- conventions without modification.

-- ############################################################
-- ##  021_account_default_currency.sql
-- ############################################################

-- ============================================================
-- 021_account_default_currency
--
-- Make the default deal currency configurable per account.
--
-- Before this, the app hardcoded USD everywhere — deal-value
-- formatters, the new-deal form, and automation-created deals all
-- assumed USD. wacrm is self-hostable and used globally, so a fixed
-- USD default made deal tracking unhelpful for non-US businesses
-- (issue #218).
--
-- We add a single `default_currency` column to `accounts`. New deals
-- and all aggregated totals (pipeline/dashboard) format in this
-- currency; existing deals keep their own saved `deals.currency`.
-- We enforce one currency per account (no FX conversion) — the
-- issue’s recommended first pass.
--
-- RLS: no change needed. The existing `accounts_update` policy
-- (017) already restricts writes to admins+, which is exactly who
-- should change an account-wide setting.
-- ============================================================

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS default_currency TEXT NOT NULL DEFAULT 'USD';

-- Keep the value an ISO-4217-shaped 3-letter uppercase code without
-- pinning to a fixed enum — forks can use any currency Intl supports.
ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_default_currency_format;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_default_currency_format
  CHECK (default_currency ~ '^[A-Z]{3}$');

-- ############################################################
-- ##  022_contact_phone_dedup.sql
-- ############################################################

-- ============================================================
-- 022_contact_phone_dedup
--
-- Prevent the same phone number from becoming multiple contacts
-- within one account (issue #212).
--
-- Until now `contacts.phone` had only a non-unique index, phone was
-- stored un-normalized ("+1 555-123-4567" vs "15551234567" are
-- distinct strings), and only the WhatsApp webhook de-duped. Manual
-- create and CSV import inserted freely, fragmenting conversations,
-- deals, and tags across duplicate rows.
--
-- This migration, in order:
--   1. adds a generated `phone_normalized` column (digits-only,
--      mirroring the app’s normalizePhone) that can never drift;
--   2. merges existing duplicates into the oldest row, re-pointing
--      all child records first so nothing is lost;
--   3. adds a UNIQUE index on (account_id, phone_normalized) — the
--      authoritative guarantee that covers every write path.
--
-- Idempotent. **No data loss** — duplicate rows are merged, not
-- dropped: child rows (conversations, messages, deals, notes, tags,
-- custom values, broadcast recipients, automation/flow records) are
-- re-pointed to the surviving (oldest) contact before deletion.
-- ============================================================

-- 1) Normalized phone — STORED generated column, kept in lockstep
--    with `phone` by Postgres. Matches normalizePhone()
--    (src/lib/whatsapp/phone-utils.ts): strip every non-digit.
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS phone_normalized TEXT
  GENERATED ALWAYS AS (regexp_replace(phone, '\D', '', 'g')) STORED;

-- 2) One-time (re-runnable) merge of existing duplicates.
--    SECURITY DEFINER so it can re-point rows across tables
--    regardless of the caller’s RLS; it only ever collapses exact
--    normalized duplicates within the same account.
CREATE OR REPLACE FUNCTION public.merge_duplicate_contacts()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_group   RECORD;
  v_survivor UUID;
  v_losers   UUID[];
  v_merged   INTEGER := 0;
BEGIN
  FOR v_group IN
    SELECT account_id,
           phone_normalized,
           array_agg(id ORDER BY created_at ASC, id ASC) AS ids
    FROM contacts
    WHERE phone_normalized <> ''
    GROUP BY account_id, phone_normalized
    HAVING count(*) > 1
  LOOP
    v_survivor := v_group.ids[1];
    v_losers   := v_group.ids[2:array_length(v_group.ids, 1)];

    -- Plain re-point: these tables have no contact-scoped unique
    -- constraint. `conversations` is ON DELETE CASCADE, so this
    -- re-point is what saves its rows (and their messages) from
    -- being deleted with the loser contact.
    UPDATE conversations                 SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
    UPDATE contact_notes                 SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
    UPDATE deals                         SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
    UPDATE broadcast_recipients          SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
    UPDATE automation_logs               SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
    UPDATE automation_pending_executions SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);

    -- Conflict-guarded re-point for UNIQUE(contact_id, tag_id):
    -- move only tags the survivor doesn’t already have, drop the rest.
    UPDATE contact_tags ct SET contact_id = v_survivor
      WHERE ct.contact_id = ANY(v_losers)
        AND NOT EXISTS (
          SELECT 1 FROM contact_tags s
          WHERE s.contact_id = v_survivor AND s.tag_id = ct.tag_id
        );
    DELETE FROM contact_tags WHERE contact_id = ANY(v_losers);

    -- Same guard for UNIQUE(contact_id, custom_field_id). Survivor’s
    -- own value wins on conflict.
    UPDATE contact_custom_values cv SET contact_id = v_survivor
      WHERE cv.contact_id = ANY(v_losers)
        AND NOT EXISTS (
          SELECT 1 FROM contact_custom_values s
          WHERE s.contact_id = v_survivor AND s.custom_field_id = cv.custom_field_id
        );
    DELETE FROM contact_custom_values WHERE contact_id = ANY(v_losers);

    -- flow_runs has a partial UNIQUE on active runs per contact.
    -- Re-point only NON-active runs (exempt from the partial index)
    -- to preserve history; any active loser run is left to be
    -- NULLed by its FK’s ON DELETE SET NULL when the loser is
    -- removed below — avoids colliding with the survivor’s active run.
    UPDATE flow_runs SET contact_id = v_survivor
      WHERE contact_id = ANY(v_losers) AND status <> 'active';

    DELETE FROM contacts WHERE id = ANY(v_losers);

    v_merged := v_merged + COALESCE(array_length(v_losers, 1), 0);
  END LOOP;

  RETURN v_merged;
END;
$$;

ALTER FUNCTION public.merge_duplicate_contacts() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.merge_duplicate_contacts() FROM PUBLIC;

-- Collapse whatever duplicates exist right now.
SELECT public.merge_duplicate_contacts();

-- 3) Authoritative guarantee. Partial index defends against any
--    empty normalized value (phone is NOT NULL, but belt-and-braces).
CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_account_phone_normalized
  ON contacts (account_id, phone_normalized)
  WHERE phone_normalized <> '';

-- ############################################################
-- ##  023_chat_media.sql
-- ############################################################

-- ============================================================
-- 023_chat_media.sql
--
-- Adds the `chat-media` Supabase Storage bucket used when an agent
-- sends a photo / video / document / voice note from the inbox
-- composer (issue #213). Today media can only be RECEIVED from
-- customers or sent via the Flows `send_media` node — never typed
-- and sent live in a 1:1 thread.
--
-- Mirrors the `flow-media` bucket (migration 016) and its
-- account-scoped storage RLS (migration 020), with two differences:
--
--   1. A separate bucket so chat attachments and flow-builder media
--      stay conceptually distinct (and so a future per-bucket size /
--      retention policy can diverge without touching flows).
--
--   2. The allowed MIME list adds the audio types Meta accepts for
--      outbound voice notes — audio/ogg (Opus), audio/mpeg, audio/aac,
--      audio/mp4, audio/amr. Browser recordings (WebM/Opus) are
--      transcoded to audio/ogg BEFORE upload, so WebM never lands
--      here and isn’t allow-listed.
--
-- Path convention (same as flow-media post-020):
--   chat-media/account-<account_id>/<timestamp>-<basename>.<ext>
-- The bucket is public so Meta can fetch the URL without auth; writes
-- are scoped to account members via the path’s first segment.
--
-- Size limit 16 MB — Meta’s tightest universal cap (video). Documents
-- can technically be 100 MB on Meta, but we hold the universal cap to
-- match flow-media and keep one limit to reason about.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- ============================================================
-- 1. chat-media storage bucket
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'chat-media',
  'chat-media',
  TRUE,
  16777216, -- 16 MB (Meta video cap; documents/images/audio fit under this)
  ARRAY[
    -- Images
    'image/png', 'image/jpeg', 'image/webp',
    -- Videos
    'video/mp4', 'video/3gpp',
    -- Documents
    'application/pdf',
    'application/vnd.ms-powerpoint',
    'application/msword',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
    -- Audio (voice notes) — only Meta-accepted outbound types. Browser
    -- WebM/Opus is transcoded to audio/ogg before upload.
    'audio/ogg',
    'audio/mpeg',
    'audio/aac',
    'audio/mp4',
    'audio/amr'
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
-- Same predicate shape as migration 020’s flow-media policies:
-- writes are allowed when the path’s first segment is
-- `account-<account_id>` for an account the caller belongs to.
-- Reads are public (the bucket is public so Meta can fetch links).
--
-- Drop-then-create (Postgres has no CREATE POLICY IF NOT EXISTS).
-- ============================================================
DROP POLICY IF EXISTS "Chat media is publicly readable" ON storage.objects;
CREATE POLICY "Chat media is publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'chat-media');

DROP POLICY IF EXISTS "Members can upload chat media" ON storage.objects;
CREATE POLICY "Members can upload chat media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can update chat media" ON storage.objects;
CREATE POLICY "Members can update chat media"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can delete chat media" ON storage.objects;
CREATE POLICY "Members can delete chat media"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

-- ############################################################
-- ##  024_member_presence.sql
-- ############################################################

-- ============================================================
-- 024_member_presence.sql — team member presence (online / away)
--
-- Adds a lightweight presence layer so the Team members roster (and
-- the inbox Assign dropdown) can show who is actively using the
-- dashboard, idle, or gone. Implements wacrm#269.
--
-- Design
--
--   The active client heartbeats its own row through the
--   `touch_presence` RPC roughly every 30s, storing only ’online’
--   or ’away’. "Offline" is NOT stored — viewers derive it from
--   staleness (`now() - last_seen_at` beyond a threshold), so a
--   closed tab / logout resolves to offline automatically without
--   relying on an unreliable unload write.
--
--   A dedicated table keeps the high-write heartbeat off the
--   otherwise-stable `profiles` row and scopes Realtime cleanly.
--
-- Visibility
--
--   Any account member can read presence for their account — the
--   same visibility as the read-only roster (`is_account_member`).
--   Writes go ONLY through the SECURITY DEFINER RPC, which derives
--   the account from the caller’s profile (never client-supplied).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ---- table -------------------------------------------------
CREATE TABLE IF NOT EXISTS member_presence (
  user_id      UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'away')),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS member_presence_account_idx
  ON member_presence(account_id);

-- ---- RLS ---------------------------------------------------
ALTER TABLE member_presence ENABLE ROW LEVEL SECURITY;

-- Account members may read every presence row for their account.
-- No client INSERT/UPDATE/DELETE policy exists: all writes flow
-- through touch_presence() below.
DROP POLICY IF EXISTS member_presence_select ON member_presence;
CREATE POLICY member_presence_select ON member_presence FOR SELECT
  USING (is_account_member(account_id));

-- ---- heartbeat RPC -----------------------------------------
-- Upserts the caller’s presence row. SECURITY DEFINER so it can
-- write despite the absence of a client write policy; the account
-- is resolved from the caller’s own profile, so a client can never
-- spoof which account it appears in.
CREATE OR REPLACE FUNCTION public.touch_presence(
  p_status TEXT DEFAULT 'online'
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('online', 'away') THEN
    RAISE EXCEPTION 'Invalid presence status: %', p_status
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id INTO v_account_id
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'No account for caller' USING ERRCODE = '22023';
  END IF;

  INSERT INTO member_presence (user_id, account_id, status, last_seen_at)
  VALUES (auth.uid(), v_account_id, p_status, now())
  ON CONFLICT (user_id) DO UPDATE
    SET status       = excluded.status,
        last_seen_at = now(),
        account_id   = excluded.account_id;
END;
$$;

-- ---- realtime ----------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'member_presence'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE member_presence;
  END IF;
END $$;

-- ############################################################
-- ##  025_filter_contacts_by_tags.sql
-- ############################################################

-- ============================================================
-- 025_filter_contacts_by_tags.sql — server-side tag filter
--
-- Why an RPC
--
--   The Contacts page filters by tag by resolving the selected
--   tags to contact ids and paging the result. Doing that on the
--   client (SELECT contact_id FROM contact_tags WHERE tag_id IN …,
--   then .in(’id’, ids) on contacts) hits two PostgREST limits for
--   accounts where a tag covers many contacts:
--     - the unbounded contact_tags select is silently capped
--       (~1000 rows), dropping contacts from the filter, and
--     - the follow-up .in(’id’, ids) pushes every matching id into
--       one IN-clause (the ~1000-value cap the broadcast sender
--       already pages around) and bloats the request URL.
--
--   Both break the total count and pagination. This function does
--   the join, de-duplication (OR across tags), ordering, windowed
--   total count, and LIMIT/OFFSET in one query so the result is
--   always complete and correctly counted.
--
-- Security
--
--   SECURITY INVOKER (the default): the function runs as the
--   caller, so the existing RLS on `contacts` and `contact_tags`
--   (account membership, migration 017) scopes the result to the
--   caller’s account. No privilege bypass — unlike the SECURITY
--   DEFINER member RPCs in 018/019.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE OR REPLACE FUNCTION public.filter_contacts_by_tags(
  p_tag_ids UUID[],
  p_search TEXT DEFAULT NULL,
  p_limit INT DEFAULT 25,
  p_offset INT DEFAULT 0
)
RETURNS TABLE (contact contacts, total_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH matched AS (
    -- Distinct contacts having ANY of the selected tags (OR),
    -- narrowed by the same name/phone/email search as the list.
    SELECT DISTINCT c.id, c.created_at
    FROM contacts c
    JOIN contact_tags ct ON ct.contact_id = c.id
    WHERE ct.tag_id = ANY(p_tag_ids)
      AND (
        p_search IS NULL
        OR c.name ILIKE '%' || p_search || '%'
        OR c.phone ILIKE '%' || p_search || '%'
        OR c.email ILIKE '%' || p_search || '%'
      )
  ),
  page AS (
    -- count(*) OVER() is evaluated before LIMIT, so it is the full
    -- match total regardless of the page being returned.
    SELECT id, count(*) OVER() AS total_count
    FROM matched
    ORDER BY created_at DESC, id
    LIMIT p_limit OFFSET p_offset
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY c.created_at DESC, c.id;
$$;

ALTER FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT) TO authenticated;

-- ############################################################
-- ##  026_api_keys.sql
-- ############################################################

-- ============================================================
-- 026_api_keys.sql — Public API credentials (groundwork)
--
-- Adds the `api_keys` table backing the public REST API
-- (`/api/v1/*`). A key authenticates a *machine* caller (a script,
-- an n8n/Zapier-style automation, a cron) against one account, the
-- same way the cookie session authenticates a *human* in the
-- dashboard.
--
-- Design notes
--   - Account-scoped, never user-scoped. A key belongs to the
--     account; `created_by` only records who minted it (audit), and
--     is ON DELETE SET NULL so removing a teammate doesn’t cascade-
--     delete the keys their automations still depend on.
--   - We store only the SHA-256 *hash* of the key, never plaintext.
--     A leaked DB snapshot (backup, log, support export) therefore
--     can’t be replayed against the API — the caller would need the
--     original key, which is returned exactly once at creation. Same
--     pattern as `account_invitations.token_hash` (migration 017/019).
--   - `key_prefix` is a short, non-secret display string
--     (`wacrm_live_a1b2c3d4`) so the dashboard can show "which key
--     is this" in a list without ever resurfacing the secret.
--   - Authorization is by `scopes[]` (scopes-only model), resolved
--     in the application layer (`src/lib/api-keys/scopes.ts`). The
--     DB doesn’t constrain the scope vocabulary — a future scope is
--     a code change, not a migration.
--
-- RLS
--   `api_keys` is a settings-class table: any member may *read* the
--   roster of keys for their account; only admin+ may create/revoke
--   (mirrors the `tags` / `custom_fields` policies in 017). The
--   public-API auth path itself reads keys with the service-role
--   client (RLS-bypassing) because an API caller has no Supabase
--   session and therefore no `auth.uid()` for a policy to match.
--
-- Idempotent — safe to run multiple times. Table uses IF NOT
-- EXISTS; policies are dropped before recreate (Postgres has no
-- CREATE POLICY IF NOT EXISTS).
-- ============================================================

CREATE TABLE IF NOT EXISTS api_keys (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  name         text NOT NULL,
  key_prefix   text NOT NULL,             -- display only, e.g. "wacrm_live_a1b2c3d4"
  key_hash     text NOT NULL UNIQUE,      -- SHA-256 hex of the full plaintext key
  scopes       text[] NOT NULL DEFAULT '{}',
  last_used_at timestamptz,
  expires_at   timestamptz,               -- NULL = never expires
  revoked_at   timestamptz,               -- NULL = active
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- account_id: every "list this account’s keys" query filters on it.
CREATE INDEX IF NOT EXISTS api_keys_account_id_idx ON api_keys (account_id);
-- key_hash: the hot path is the per-request auth lookup by hash. The
-- UNIQUE constraint already creates an index, but spell it out so the
-- intent (this is the lookup key) is documented and survives a future
-- drop of the UNIQUE constraint.
CREATE INDEX IF NOT EXISTS api_keys_key_hash_idx ON api_keys (key_hash);

ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;

-- SELECT: any member of the account (viewer+) can see the roster.
-- key_hash is in the table but the dashboard never selects it.
DROP POLICY IF EXISTS api_keys_select ON api_keys;
CREATE POLICY api_keys_select ON api_keys FOR SELECT
  USING (is_account_member(account_id));

-- INSERT / UPDATE / DELETE: admin+ only (settings-class). Revoking a
-- key is an UPDATE that sets `revoked_at`; we keep DELETE available
-- too for operators who’d rather hard-delete.
DROP POLICY IF EXISTS api_keys_insert ON api_keys;
CREATE POLICY api_keys_insert ON api_keys FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS api_keys_update ON api_keys;
CREATE POLICY api_keys_update ON api_keys FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS api_keys_delete ON api_keys;
CREATE POLICY api_keys_delete ON api_keys FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ############################################################
-- ##  027_notifications.sql
-- ############################################################

-- ============================================================
-- NOTIFICATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Recipient — the agent this notification is for.
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'conversation_assigned'
    CHECK (type IN ('conversation_assigned')),
  conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  -- Who triggered the notification. NULL means an automation / the
  -- system did it rather than a signed-in teammate.
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  body TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON notifications(user_id)
  WHERE read_at IS NULL;

-- Full replica identity so realtime UPDATE payloads include old column
-- values. Without this, payload.old only carries the primary key, which
-- makes it impossible to derive whether a row was unread before the update.
ALTER TABLE notifications REPLICA IDENTITY FULL;

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

-- Recipients can read and mark their own notifications as read.
-- No client INSERT/DELETE policy — rows are created exclusively by
-- the SECURITY DEFINER trigger function below.
DROP POLICY IF EXISTS notifications_select ON notifications;
DROP POLICY IF EXISTS notifications_update ON notifications;
CREATE POLICY notifications_select ON notifications FOR SELECT
  USING (auth.uid() = user_id);
-- Only read_at updates are meaningful from the client; restrict via a
-- column-level security policy so other fields cannot be rewritten.
CREATE POLICY notifications_update ON notifications FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Restrict to read_at column only at the column-privilege level so
-- clients cannot overwrite title, body, or other immutable fields.
REVOKE UPDATE ON notifications FROM authenticated;
GRANT UPDATE (read_at) ON notifications TO authenticated;

-- ============================================================
-- TRIGGER — notify on conversation assignment
-- ============================================================
CREATE OR REPLACE FUNCTION notify_conversation_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_agent_id IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.assigned_agent_id IS NULL
       OR NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Skip self-assignment — nothing to notify the agent about.
  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = NEW.contact_id;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
  END IF;

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body
  ) VALUES (
    NEW.account_id,
    NEW.assigned_agent_id,
    'conversation_assigned',
    NEW.id,
    NEW.contact_id,
    auth.uid(),
    'New conversation assigned',
    COALESCE(v_actor_name, 'Someone') || ' assigned you a conversation with '
      || COALESCE(v_contact_name, 'a contact')
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never let a notification failure block the assignment itself.
  RAISE WARNING 'Failed to create assignment notification for conversation %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION notify_conversation_assigned() OWNER TO postgres;

DROP TRIGGER IF EXISTS on_conversation_assigned ON conversations;
CREATE TRIGGER on_conversation_assigned
  AFTER INSERT OR UPDATE OF assigned_agent_id ON conversations
  FOR EACH ROW EXECUTE FUNCTION notify_conversation_assigned();

-- ============================================================
-- ENABLE REALTIME
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE notifications;
  END IF;
END $$;

-- ############################################################
-- ##  028_webhook_endpoints.sql
-- ############################################################

-- ============================================================
-- 028_webhook_endpoints.sql — Outbound event webhooks (public API)
--
-- Lets an account register HTTPS endpoints that wacrm POSTs to when
-- something happens (an inbound message arrives, a delivery status
-- changes, a conversation is created). This is the "react to inbound"
-- half of the public API (#245): instead of polling
-- `GET /api/v1/conversations`, an automation subscribes once and is
-- pushed the events it cares about.
--
-- Design notes
--   - Account-scoped, never user-scoped (same as `api_keys`).
--     `created_by` records who registered it (audit); ON DELETE SET
--     NULL so removing a teammate doesn’t drop their integration’s
--     endpoint.
--   - `secret` is the HMAC signing key. UNLIKE `api_keys` (where we
--     store only a hash because the key is a bearer credential the
--     *client* presents), here *we* sign each outgoing payload with
--     the secret and the receiver verifies it — so we need the
--     plaintext at delivery time. We store it AES-256-GCM-encrypted
--     at rest (same `encrypt()`/`decrypt()` as `whatsapp_config.
--     access_token`), and return the plaintext to the creator exactly
--     once so they can configure their verifier.
--   - `events[]` is the subscription filter (free text[], validated
--     in the app layer against `src/lib/webhooks/events.ts` — a new
--     event type is a code change, not a migration, mirroring scopes).
--   - `failure_count` counts *consecutive* delivery failures; the
--     deliverer auto-sets `is_active = false` once it crosses a
--     threshold so a permanently-dead endpoint stops being retried.
--     A successful delivery resets it to 0.
--
-- RLS
--   Settings-class, mirroring `api_keys`: any member may read the
--   roster; only admin+ may create/update/delete. The delivery path
--   and the public-API management routes both use the service-role
--   client (an API caller has no `auth.uid()`), so RLS is the guard
--   for any dashboard UI that reads the table directly.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  url              text NOT NULL,             -- HTTPS endpoint we POST to
  secret           text NOT NULL,             -- AES-256-GCM-encrypted HMAC signing secret
  events           text[] NOT NULL DEFAULT '{}',
  is_active        boolean NOT NULL DEFAULT true,
  last_delivery_at timestamptz,               -- last successful delivery
  failure_count    integer NOT NULL DEFAULT 0, -- consecutive failures; reset to 0 on success
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- Every delivery + management query filters by account_id.
CREATE INDEX IF NOT EXISTS webhook_endpoints_account_id_idx
  ON webhook_endpoints (account_id);

ALTER TABLE webhook_endpoints ENABLE ROW LEVEL SECURITY;

-- SELECT: any member of the account (viewer+) can see the roster.
DROP POLICY IF EXISTS webhook_endpoints_select ON webhook_endpoints;
CREATE POLICY webhook_endpoints_select ON webhook_endpoints FOR SELECT
  USING (is_account_member(account_id));

-- INSERT / UPDATE / DELETE: admin+ only (settings-class).
DROP POLICY IF EXISTS webhook_endpoints_insert ON webhook_endpoints;
CREATE POLICY webhook_endpoints_insert ON webhook_endpoints FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS webhook_endpoints_update ON webhook_endpoints;
CREATE POLICY webhook_endpoints_update ON webhook_endpoints FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS webhook_endpoints_delete ON webhook_endpoints;
CREATE POLICY webhook_endpoints_delete ON webhook_endpoints FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ============================================================
-- Atomic consecutive-failure counter.
--
-- The deliverer records failures through this function rather than a
-- read-modify-write: two deliveries to the same endpoint can run
-- concurrently (e.g. conversation.created + message.received for one
-- inbound message), and a client-side `count = count + 1` would lose
-- increments, so a dead endpoint might never reach the auto-disable
-- threshold. The `+ 1` and the disable decision happen in one UPDATE.
-- Only ever disables (never re-enables) — re-enabling is an explicit
-- PATCH by an admin, which resets the counter.
-- ============================================================
CREATE OR REPLACE FUNCTION public.record_webhook_failure(
  endpoint_id uuid,
  max_failures int
)
RETURNS void AS $$
  UPDATE webhook_endpoints
  SET failure_count = failure_count + 1,
      is_active = CASE
        WHEN failure_count + 1 >= max_failures THEN false
        ELSE is_active
      END
  WHERE id = endpoint_id;
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public;

-- ############################################################
-- ##  029_ai_reply.sql
-- ############################################################

-- ============================================================
-- 029_ai_reply.sql — AI reply assistant (bring-your-own-key)
--
-- Adds the account-level config for the AI reply assistant plus the
-- two per-conversation columns the auto-reply bot needs to stay
-- bounded.
--
-- Design notes
--   - `ai_configs` is account-scoped and UNIQUE(account_id) — one AI
--     setup per workspace, exactly like `whatsapp_config`. Teammates
--     inside an account share it.
--   - `api_key` is the caller’s own OpenAI / Anthropic key. We call
--     the provider *with* it on every draft/auto-reply, so we need the
--     plaintext at call time — stored AES-256-GCM-encrypted at rest
--     (same `encrypt()`/`decrypt()` as `whatsapp_config.access_token`
--     and `webhook_endpoints.secret`) and never returned to the client
--     after save (the settings UI shows a masked placeholder).
--   - `created_by` records who saved it (audit); ON DELETE SET NULL so
--     removing a teammate doesn’t drop the workspace’s AI config.
--   - `is_active` is the master switch (draft + auto-reply both off
--     when false). `auto_reply_enabled` gates only the inbound bot;
--     `auto_reply_max_per_conversation` caps how many times the bot
--     will answer one thread before going quiet (prevents runaway
--     loops / bill blowout on a chatty customer).
--
--   - `conversations.ai_autoreply_disabled` — set true when the model
--     signals a human handoff, or when someone turns the bot off for
--     that one thread. Sticky: once a conversation is handed off it
--     stays off until explicitly re-enabled.
--   - `conversations.ai_reply_count` — running count of bot auto-
--     replies in the thread, checked against
--     `auto_reply_max_per_conversation`.
--
-- RLS
--   Settings-class, mirroring `whatsapp_config` / `webhook_endpoints`:
--   any member (viewer+) may read the config — the inbox draft button
--   needs to know whether AI is on — but only admin+ may create /
--   update / delete it. The auto-reply path runs under the service-role
--   client (a webhook has no `auth.uid()`), so RLS guards dashboard
--   reads, not the engine.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS ai_configs (
  id                                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id                        uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  created_by                        uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  provider                          text NOT NULL CHECK (provider IN ('openai', 'anthropic')),
  model                             text NOT NULL,
  api_key                           text NOT NULL,            -- AES-256-GCM-encrypted BYO provider key
  system_prompt                     text,                     -- business context / persona / tone
  is_active                         boolean NOT NULL DEFAULT false,
  auto_reply_enabled                boolean NOT NULL DEFAULT false,
  auto_reply_max_per_conversation   integer NOT NULL DEFAULT 3
                                      CHECK (auto_reply_max_per_conversation BETWEEN 1 AND 20),
  created_at                        timestamptz NOT NULL DEFAULT now(),
  updated_at                        timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE ai_configs ENABLE ROW LEVEL SECURITY;

-- SELECT: any member of the account (viewer+) can see the config so
-- the inbox knows whether the "Draft with AI" affordance is live.
DROP POLICY IF EXISTS ai_configs_select ON ai_configs;
CREATE POLICY ai_configs_select ON ai_configs FOR SELECT
  USING (is_account_member(account_id));

-- INSERT / UPDATE / DELETE: admin+ only (settings-class).
DROP POLICY IF EXISTS ai_configs_insert ON ai_configs;
CREATE POLICY ai_configs_insert ON ai_configs FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_configs_update ON ai_configs;
CREATE POLICY ai_configs_update ON ai_configs FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_configs_delete ON ai_configs;
CREATE POLICY ai_configs_delete ON ai_configs FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- Keep updated_at fresh on every write.
CREATE OR REPLACE FUNCTION public.update_ai_configs_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ai_configs_updated_at ON ai_configs;
CREATE TRIGGER ai_configs_updated_at
  BEFORE UPDATE ON ai_configs
  FOR EACH ROW
  EXECUTE FUNCTION public.update_ai_configs_updated_at();

-- ============================================================
-- Per-conversation auto-reply control.
-- ============================================================
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS ai_autoreply_disabled boolean NOT NULL DEFAULT false;

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS ai_reply_count integer NOT NULL DEFAULT 0;

-- ============================================================
-- Atomic auto-reply slot claim.
--
-- The bot claims a reply slot through this function rather than a
-- read-then-write from the app: two inbound messages on one
-- conversation can be processed concurrently, and a client-side
-- "read count, check < cap, then increment" would let both pass the
-- check and overshoot the per-conversation cap. Here the cap check and
-- the `+ 1` happen in a single UPDATE, so exactly `max_replies` slots
-- can ever be claimed. Returns true when a slot was claimed (the caller
-- may send), false when the cap is already reached (skip).
-- ============================================================
CREATE OR REPLACE FUNCTION public.claim_ai_reply_slot(
  conversation_id uuid,
  max_replies integer
)
RETURNS boolean AS $$
  WITH claimed AS (
    UPDATE conversations
    SET ai_reply_count = ai_reply_count + 1
    WHERE id = conversation_id
      AND ai_reply_count < max_replies
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public;

-- The auto-reply bot claims slots under the service-role client (the
-- inbound webhook has no auth.uid()), so it needs EXECUTE. SECURITY
-- DEFINER alone is not enough — it sets the privileges the function runs
-- *with*, not who may call it. Without this grant the RPC fails with
-- permission-denied on instances where the default PUBLIC execute
-- privilege has been revoked (hardened / self-hosted Supabase), and the
-- bot silently never replies. Only the service role claims slots, so we
-- grant to it alone (mirrors 007 / 012). See migration 031 / issue #345.
GRANT EXECUTE ON FUNCTION public.claim_ai_reply_slot(uuid, integer) TO service_role;

-- ############################################################
-- ##  030_ai_knowledge.sql
-- ############################################################

-- ============================================================
-- 030_ai_knowledge.sql — AI knowledge base (RAG grounding)
--
-- Gives the AI assistant (migration 029) an account-owned knowledge
-- base — FAQ / policy / product text — that it retrieves into every
-- draft and auto-reply, so it can answer business-specific questions
-- instead of handing off.
--
-- Hybrid retrieval:
--   - Lexical: a generated `fts` tsvector on each chunk, ranked with
--     ts_rank. Works for every account with no extra credentials.
--   - Semantic: an optional pgvector `embedding` per chunk (OpenAI
--     text-embedding-3-small, 1536 dims), populated only when the
--     account configures an embeddings key. Anthropic-only accounts
--     (Anthropic has no embeddings API) keep the lexical path with
--     zero extra setup.
--
-- pgvector: `CREATE EXTENSION IF NOT EXISTS vector` works on a stock
-- Postgres. On hosted Supabase the extension usually lives in the
-- `extensions` schema — if your project pins that, run
-- `create extension if not exists vector with schema extensions;`
-- once, then this file is a no-op for the extension.
--
-- RLS: settings-class, mirroring `ai_configs` / `whatsapp_config` —
-- any member may read the knowledge base; only admin+ may change it.
-- The retrieval RPCs and the ingest path run under the service-role
-- client (the auto-reply bot has no auth.uid()), so RLS guards
-- dashboard reads.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS vector;

-- Optional embeddings key (OpenAI-compatible). When set, the KB is
-- embedded and semantic search turns on. Stored AES-256-GCM-encrypted,
-- same as ai_configs.api_key.
ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS embeddings_api_key text;

-- ============================================================
-- Documents — one row per KB entry the user pastes (title + body).
-- ============================================================
CREATE TABLE IF NOT EXISTS ai_knowledge_documents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  title       text NOT NULL,
  content     text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_knowledge_documents_account_id_idx
  ON ai_knowledge_documents (account_id);

ALTER TABLE ai_knowledge_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_knowledge_documents_select ON ai_knowledge_documents;
CREATE POLICY ai_knowledge_documents_select ON ai_knowledge_documents FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS ai_knowledge_documents_insert ON ai_knowledge_documents;
CREATE POLICY ai_knowledge_documents_insert ON ai_knowledge_documents FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_knowledge_documents_update ON ai_knowledge_documents;
CREATE POLICY ai_knowledge_documents_update ON ai_knowledge_documents FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_knowledge_documents_delete ON ai_knowledge_documents;
CREATE POLICY ai_knowledge_documents_delete ON ai_knowledge_documents FOR DELETE
  USING (is_account_member(account_id, 'admin'));

CREATE OR REPLACE FUNCTION public.update_ai_knowledge_documents_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ai_knowledge_documents_updated_at ON ai_knowledge_documents;
CREATE TRIGGER ai_knowledge_documents_updated_at
  BEFORE UPDATE ON ai_knowledge_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.update_ai_knowledge_documents_updated_at();

-- ============================================================
-- Chunks — retrieval units. `account_id` is denormalized off the
-- document so the match RPCs and RLS filter without a join.
-- ============================================================
CREATE TABLE IF NOT EXISTS ai_knowledge_chunks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id  uuid NOT NULL REFERENCES ai_knowledge_documents(id) ON DELETE CASCADE,
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  chunk_index  integer NOT NULL DEFAULT 0,
  content      text NOT NULL,
  -- Language-neutral FTS config: wacrm is used in many languages
  -- (its markets include BR / LATAM / IN), and this lexical path is the
  -- fallback for accounts without an embeddings key. `’simple’` tokenizes
  -- + lowercases without English-only stemming/stopwords, so it degrades
  -- gracefully in any language. (Per-account language config is a
  -- follow-up; accounts wanting paraphrase/morphology matching add an
  -- embeddings key for the semantic path.)
  fts          tsvector GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED,
  embedding    vector(1536),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_account_id_idx
  ON ai_knowledge_chunks (account_id);
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_document_id_idx
  ON ai_knowledge_chunks (document_id);
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_fts_idx
  ON ai_knowledge_chunks USING gin (fts);
-- Cosine-distance ANN index for the semantic path. Rows with a NULL
-- embedding (lexical-only accounts) are simply absent from it.
--
-- HNSW (not IVFFlat): per-account knowledge bases start empty and grow
-- incrementally, and IVFFlat must be trained on existing rows — built
-- against an empty/tiny table its centroids are meaningless and recall
-- is poor until it’s large and REINDEXed. HNSW needs no training and is
-- accurate from the first row.
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_embedding_idx
  ON ai_knowledge_chunks USING hnsw (embedding vector_cosine_ops);

ALTER TABLE ai_knowledge_chunks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_knowledge_chunks_select ON ai_knowledge_chunks;
CREATE POLICY ai_knowledge_chunks_select ON ai_knowledge_chunks FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS ai_knowledge_chunks_insert ON ai_knowledge_chunks;
CREATE POLICY ai_knowledge_chunks_insert ON ai_knowledge_chunks FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_knowledge_chunks_update ON ai_knowledge_chunks;
CREATE POLICY ai_knowledge_chunks_update ON ai_knowledge_chunks FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_knowledge_chunks_delete ON ai_knowledge_chunks;
CREATE POLICY ai_knowledge_chunks_delete ON ai_knowledge_chunks FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ============================================================
-- Retrieval RPCs. Both SECURITY DEFINER and hard-scoped to the passed
-- account_id so the service-role caller can only ever read one
-- account’s chunks.
-- ============================================================

-- Lexical: full-text rank. `plainto_tsquery` turns a raw customer
-- message into a query safely (no operator injection). Uses the same
-- language-neutral `’simple’` config as the stored `fts` column.
CREATE OR REPLACE FUNCTION public.match_ai_knowledge_fts(
  p_account_id  uuid,
  p_query       text,
  p_match_count integer
)
RETURNS TABLE (id uuid, content text, rank real) AS $$
  SELECT c.id,
         c.content,
         ts_rank(c.fts, plainto_tsquery('simple', p_query)) AS rank
  FROM ai_knowledge_chunks c
  WHERE c.account_id = p_account_id
    AND c.fts @@ plainto_tsquery('simple', p_query)
  ORDER BY rank DESC
  LIMIT GREATEST(p_match_count, 0);
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- Semantic: cosine distance against the query embedding. Only rows
-- that actually have an embedding participate.
--
-- `p_query_embedding` is declared `text` (not `vector`) and cast inside:
-- the caller sends the canonical pgvector literal `[0.1,0.2,...]` as a
-- plain string, so there’s no ambiguity in how PostgREST binds a JSON
-- value to a `vector` parameter. Casting a literal to a constant vector
-- still lets the HNSW index serve the `<=>` order-by.
CREATE OR REPLACE FUNCTION public.match_ai_knowledge_semantic(
  p_account_id      uuid,
  p_query_embedding text,
  p_match_count     integer
)
RETURNS TABLE (id uuid, content text, distance real) AS $$
  SELECT c.id,
         c.content,
         (c.embedding <=> p_query_embedding::vector(1536)) AS distance
  FROM ai_knowledge_chunks c
  WHERE c.account_id = p_account_id
    AND c.embedding IS NOT NULL
  ORDER BY c.embedding <=> p_query_embedding::vector(1536)
  LIMIT GREATEST(p_match_count, 0);
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- Lock down EXECUTE (mirrors migrations 018 / 025). These are
-- SECURITY DEFINER and would otherwise default to PUBLIC — i.e. the
-- anon role — which, since the function bypasses RLS and only gates on
-- the passed account_id, would let an unauthenticated caller read any
-- account’s knowledge base. The draft path calls them as `authenticated`
-- and the auto-reply bot as `service_role`.
REVOKE ALL ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer) TO authenticated, service_role;

-- ############################################################
-- ##  031_ai_reply_slot_grant.sql
-- ############################################################

-- ============================================================
-- 031_ai_reply_slot_grant.sql — fix: AI auto-reply never fires
--
-- Migration 029 created `claim_ai_reply_slot(uuid, integer)` as a
-- SECURITY DEFINER function but never GRANTed EXECUTE on it — the only
-- function in the schema missing its grant (cf. 007, 012, 018, 019,
-- 025, 030, which all grant EXECUTE explicitly).
--
-- SECURITY DEFINER changes the privileges a function runs *with*, not
-- who may *call* it: the caller still needs EXECUTE. On Postgres
-- instances where the default PUBLIC execute privilege on public-schema
-- functions has been revoked (standard on hardened / self-hosted
-- Supabase), `service_role` therefore cannot invoke it. The AI
-- auto-reply path runs entirely under the service-role client (the
-- inbound webhook has no auth.uid()), so `db.rpc(’claim_ai_reply_slot’)`
-- fails with permission-denied, the caller bails before sending, and the
-- bot silently never answers ANY inbound message — while the Playground
-- (which never claims a slot) keeps working. See issue #345.
--
-- Only the service role ever claims a slot, so we grant to it alone —
-- matching the increment-counter precedent in 007 / 012, and never
-- exposing a counter-mutating function to end users.
--
-- Idempotent — GRANT is a no-op when the privilege already exists.
-- ============================================================

GRANT EXECUTE ON FUNCTION public.claim_ai_reply_slot(uuid, integer) TO service_role;

-- ############################################################
-- ##  032_fix_ai_knowledge_membership.sql
-- ############################################################

-- ============================================================
-- 032_fix_ai_knowledge_membership.sql — stop cross-account KB
--                                        reads (GHSA-fg5p-2qc3-jmxr, H2)
--
-- The problem
--
--   `match_ai_knowledge_fts` and `match_ai_knowledge_semantic`
--   (migration 030) are SECURITY DEFINER, so they bypass RLS. They
--   filter only on the caller-supplied `p_account_id` and never
--   call `is_account_member()`, yet they are GRANTed to
--   `authenticated`. The 030 header assumed only the service-role
--   bot would call them, but any logged-in user can hit PostgREST
--   directly with a foreign `p_account_id` and read another
--   tenant’s knowledge base:
--
--     POST /rest/v1/rpc/match_ai_knowledge_fts
--       { "p_account_id": "<victim>", "p_query": "price",
--         "p_match_count": 1000 }
--
-- The fix
--
--   Recreate both functions as SECURITY INVOKER — the only change
--   is the security mode; the bodies are byte-for-byte the same.
--   The existing SELECT policy
--     ai_knowledge_chunks_select = is_account_member(account_id)
--   then governs `authenticated` callers, so a foreign
--   `p_account_id` returns zero rows, while the auto-reply bot
--   (service_role) still bypasses RLS and works unchanged. This
--   mirrors the deliberate SECURITY INVOKER choice in
--   `filter_contacts_by_tags` (migration 025).
--
--   The legitimate draft path already passes the caller’s *own*
--   accountId (see src/lib/ai/knowledge.ts → retrieveKnowledge),
--   so it keeps returning that account’s chunks under RLS.
--
-- NOTE FOR MAINTAINER
--
--   This migration was not run against a live database. Validate
--   the two checks at the bottom in your own environment. If you
--   would rather keep these SECURITY DEFINER, the alternative is to
--   add `AND (auth.role() = ’service_role’ OR
--   is_account_member(p_account_id))` to each WHERE clause instead.
-- ============================================================

-- Lexical: full-text rank. Body unchanged from migration 030 —
-- only SECURITY DEFINER → SECURITY INVOKER differs.
CREATE OR REPLACE FUNCTION public.match_ai_knowledge_fts(
  p_account_id  uuid,
  p_query       text,
  p_match_count integer
)
RETURNS TABLE (id uuid, content text, rank real) AS $$
  SELECT c.id,
         c.content,
         ts_rank(c.fts, plainto_tsquery('simple', p_query)) AS rank
  FROM ai_knowledge_chunks c
  WHERE c.account_id = p_account_id
    AND c.fts @@ plainto_tsquery('simple', p_query)
  ORDER BY rank DESC
  LIMIT GREATEST(p_match_count, 0);
$$ LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public;

-- Semantic: cosine distance. Body unchanged from migration 030 —
-- only SECURITY DEFINER → SECURITY INVOKER differs.
CREATE OR REPLACE FUNCTION public.match_ai_knowledge_semantic(
  p_account_id      uuid,
  p_query_embedding text,
  p_match_count     integer
)
RETURNS TABLE (id uuid, content text, distance real) AS $$
  SELECT c.id,
         c.content,
         (c.embedding <=> p_query_embedding::vector(1536)) AS distance
  FROM ai_knowledge_chunks c
  WHERE c.account_id = p_account_id
    AND c.embedding IS NOT NULL
  ORDER BY c.embedding <=> p_query_embedding::vector(1536)
  LIMIT GREATEST(p_match_count, 0);
$$ LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public;

-- Re-assert the EXECUTE grants (CREATE OR REPLACE preserves them,
-- but keep them explicit and re-runnable — mirrors migration 030).
REVOKE ALL ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer) TO authenticated, service_role;

-- ============================================================
-- Manual validation (run against a live instance — no automated
-- SQL test harness exists in this repo):
--
--   1. As a non-member JWT, calling either RPC with a foreign
--      p_account_id must return zero rows:
--        POST /rest/v1/rpc/match_ai_knowledge_fts
--          { "p_account_id": "<other-account>", "p_query": "price",
--            "p_match_count": 1000 }              -> []
--   2. The draft flow (own accountId, authenticated) and the
--      auto-reply bot (service_role) must still return the
--      account’s own chunks.
-- ============================================================

-- ############################################################
-- ##  033_ai_reply_polish.sql
-- ############################################################

-- ============================================================
-- 033_ai_reply_polish.sql — AI reply assistant polish
--
-- Follow-ups to 029_ai_reply / 030_ai_knowledge that make the
-- auto-reply bot visible and controllable from the inbox, complete the
-- handoff, and record token spend:
--
--   1. messages.ai_generated       — marks a reply the bot sent (vs a
--                                     deterministic Flow/bot send), so
--                                     the inbox can badge it "AI".
--   2. ai_configs.handoff_agent_id — where a handed-off conversation is
--                                     routed. NULL = leave unassigned
--                                     (drop into the shared queue).
--   3. conversations.ai_handoff_summary
--                                  — a short internal note the bot writes
--                                    when it hands off, surfaced to the
--                                    agent who takes over.
--   4. ai_usage_log                — per-run provider token usage, for
--                                    cost visibility on the account’s BYO
--                                    key. Written by the service role from
--                                    the draft route + auto-reply bot.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. Mark AI-generated messages.
--
-- Auto-replies are inserted as sender_type=’bot’ (same as Flow sends);
-- this column is the only thing that distinguishes an LLM reply from a
-- deterministic one, so the inbox can show the "AI" badge on the right
-- bubbles only.
-- ============================================================
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS ai_generated boolean NOT NULL DEFAULT false;

-- ============================================================
-- 2. Handoff routing target + 3. handoff summary.
-- ============================================================
ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS handoff_agent_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS ai_handoff_summary text;

-- ============================================================
-- 4. Per-run token-usage log.
--
-- One row per LLM call (draft or auto-reply). Best-effort: the writer
-- never blocks a reply on a failed insert. Kept append-only; prune with
-- a scheduled job if it grows (an active account writes a handful of
-- rows per conversation).
--
-- RLS: admin+ read (spend is billing-class, not something a viewer/agent
-- needs). Writes come from the service-role client (webhook + route),
-- which bypasses RLS, so there is no INSERT policy for `authenticated`.
-- ============================================================
CREATE TABLE IF NOT EXISTS ai_usage_log (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id   uuid REFERENCES conversations(id) ON DELETE SET NULL,
  -- ’auto_reply’ | ’draft’ — which surface spent the tokens.
  mode              text NOT NULL CHECK (mode IN ('auto_reply', 'draft')),
  provider          text NOT NULL CHECK (provider IN ('openai', 'anthropic')),
  model             text NOT NULL,
  prompt_tokens     integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  total_tokens      integer NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- Account-scoped, newest-first reads (usage dashboards, "spend this
-- month") — the only access pattern.
CREATE INDEX IF NOT EXISTS idx_ai_usage_log_account_created
  ON ai_usage_log(account_id, created_at DESC);

ALTER TABLE ai_usage_log ENABLE ROW LEVEL SECURITY;

-- SELECT: admin+ only (spend visibility is settings/billing-class).
DROP POLICY IF EXISTS ai_usage_log_select ON ai_usage_log;
CREATE POLICY ai_usage_log_select ON ai_usage_log FOR SELECT
  USING (is_account_member(account_id, 'admin'));

-- No INSERT/UPDATE/DELETE policies for `authenticated`: the log is
-- written exclusively by the service role (webhook + draft route) and
-- is never mutated from the client.

-- ############################################################
-- ##  034_fix_profiles_update_rls.sql
-- ############################################################

-- ============================================================
-- 034_fix_profiles_update_rls.sql — lock down privilege columns
--                                    on profiles (GHSA-fg5p-2qc3-jmxr, C1)
--
-- NOTE: renamed from 031 → 034 to resolve a duplicate migration version.
-- The 031 slot was already taken by 031_ai_reply_slot_grant.sql (#345),
-- so shipping this as 031 too made a clean `supabase db` apply fail with
-- a duplicate schema_migrations key (SQLSTATE 23505). This migration is
-- idempotent (DROP POLICY IF EXISTS / CREATE OR REPLACE) and independent
-- of the AI tables, so re-sequencing it after 033 is safe.
--
-- The problem
--
--   The `profiles_update` RLS policy from migration 017 gates on
--   `auth.uid() = user_id` only — it lets a user edit their *own*
--   row, which is correct for self-service fields (full_name,
--   avatar). But `account_role` and `account_id` also live on
--   `profiles`, and they are the source of truth for
--   `is_account_member()`. RLS constrains *which rows* you may
--   update, not *which columns*, and no column-level GRANT or
--   trigger guards them. So the normal `authenticated` browser
--   client can self-serve a privilege escalation / tenant move:
--
--     -- viewer self-promotes to owner of the shared account
--     UPDATE profiles SET account_role = ’owner’ WHERE user_id = auth.uid();
--     -- attacker relocates into a victim tenant
--     UPDATE profiles SET account_id = ’<victim>’ WHERE user_id = auth.uid();
--
--   Both pass the WITH CHECK because `user_id` is unchanged.
--
-- The fix
--
--   A BEFORE UPDATE trigger that rejects any change to
--   `account_role` / `account_id` when the caller is the
--   `authenticated` role (the browser). The legitimate writers are
--   unaffected:
--     - handle_new_user + the 018/019 member/invitation RPCs are
--       SECURITY DEFINER owned by `postgres`, so `current_user` is
--       `postgres`, not `authenticated`.
--     - the server backend runs as `service_role`.
--   Self-service edits that leave both columns untouched (the
--   IS DISTINCT FROM checks are false) also pass through freely.
--
--   Membership stays owned by the supervised RPCs (018/019), which
--   is exactly the model migration 018’s header describes.
--
-- NOTE FOR MAINTAINER
--
--   `current_user` is the reliable discriminator here because every
--   sanctioned writer runs as postgres (DEFINER) or service_role,
--   and PostgREST’s browser clients run as `authenticated`. If you
--   ever add a NON-definer RPC or a new role that must write these
--   columns, extend the guard’s role check accordingly.
--
--   VALIDATED (2026-09-09, P0-SEC-06). This header used to end with
--   "this migration was not run against a live database", which for a
--   privilege-escalation defence is the same as not having one: it
--   was never known to work. It has now been run against a live
--   instance, through PostgREST, with a real viewer’s JWT:
--
--     PATCH profiles {"account_role":"owner"}      -> 403 / 42501
--     PATCH profiles {"account_id":"<other>"}      -> 403 / 42501
--     PATCH profiles {"full_name":"..."}           -> 204
--     rpc/set_member_role (as owner)               -> 204
--
--   The counterweights matter as much as the denials: a trigger that
--   rejected every write to `profiles` would pass the first two and
--   break the product.
--
--   This is now a standing regression test, not a one-off: see
--   e2e/privilege-columns.spec.ts. Verified that it detects the
--   absence -- dropping this trigger fails its three attack cases,
--   and the two counterweights keep passing. While the trigger was
--   dropped the viewer really did end up `admin` in the other
--   tenant, which is what the attack does when nothing stops it.
-- ============================================================

CREATE OR REPLACE FUNCTION public.enforce_profile_privilege_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (NEW.account_role IS DISTINCT FROM OLD.account_role
      OR NEW.account_id IS DISTINCT FROM OLD.account_id)
     AND current_user = 'authenticated'
  THEN
    RAISE EXCEPTION
      'account_role and account_id cannot be changed directly; use the account member/invitation RPCs'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_profile_privilege_columns() OWNER TO postgres;

DROP TRIGGER IF EXISTS enforce_profile_privilege_columns ON public.profiles;
CREATE TRIGGER enforce_profile_privilege_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_privilege_columns();

-- ============================================================
-- Validation
--
-- Automated, and run on every `pnpm test:e2e`:
--   e2e/privilege-columns.spec.ts
--
-- Against a client project you have just migrated, the same four
-- checks by hand — the catalog can only tell you the trigger exists,
-- not that it works:
--
--   1. As a viewer/member JWT via PostgREST, both of these must
--      return 42501 (insufficient_privilege):
--        PATCH /rest/v1/profiles?user_id=eq.<self> { "account_role": "owner" }
--        PATCH /rest/v1/profiles?user_id=eq.<self> { "account_id": "<other>" }
--   2. A self-service edit that leaves both columns alone must
--      still succeed:
--        PATCH /rest/v1/profiles?user_id=eq.<self> { "full_name": "New Name" }
--   3. The member/invitation RPCs (set_member_role,
--      transfer_account_ownership, redeem_invitation) must still
--      succeed — they run SECURITY DEFINER as postgres.
--
-- docs/deploy/check-applied.sql carries the copy-pasteable curl for
-- step 1, and docs/deploy/coolify.md places it in the deploy order.
-- ============================================================

-- ############################################################
-- ##  035_interactive_messages.sql
-- ############################################################

-- ============================================================
-- 035_interactive_messages.sql
--
-- Full support for WhatsApp interactive messages (reply buttons +
-- list messages) beyond the Flows subsystem.
--
--   1. messages.interactive_payload — the structured payload of an
--      OUTBOUND interactive message (buttons / list) so it round-trips:
--      the thread can re-render the buttons/rows we sent, not just the
--      body text. Migration 010 already added ’interactive’ to the
--      content_type CHECK and the inbound `interactive_reply_id`
--      column, so no CHECK change is needed here.
--
--   2. quick_replies — reusable snippets (plain text OR a saved
--      interactive message) an agent can insert from the inbox
--      composer. Account-scoped, same tenancy model as automations.
-- ============================================================

-- 1. Outbound interactive payload -----------------------------
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS interactive_payload JSONB;

-- 2. Quick replies --------------------------------------------
CREATE TABLE IF NOT EXISTS quick_replies (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  -- Tenancy. Every member of the account shares its quick replies.
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Author / audit only — never used for tenancy isolation.
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  -- ’text’ snippets carry `content_text`; ’interactive’ snippets carry
  -- `interactive_payload` (validated app-side against Meta’s limits).
  kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'interactive')),
  content_text TEXT,
  interactive_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quick_replies_account ON quick_replies(account_id);

ALTER TABLE quick_replies ENABLE ROW LEVEL SECURITY;

-- Account-scoped policies mirroring automations (see 017): any member
-- can read; agent+ can create / edit / delete.
DROP POLICY IF EXISTS quick_replies_select ON quick_replies;
DROP POLICY IF EXISTS quick_replies_insert ON quick_replies;
DROP POLICY IF EXISTS quick_replies_update ON quick_replies;
DROP POLICY IF EXISTS quick_replies_delete ON quick_replies;
CREATE POLICY quick_replies_select ON quick_replies FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY quick_replies_insert ON quick_replies FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY quick_replies_update ON quick_replies FOR UPDATE
  USING (is_account_member(account_id, 'agent'));
CREATE POLICY quick_replies_delete ON quick_replies FOR DELETE
  USING (is_account_member(account_id, 'agent'));

DROP TRIGGER IF EXISTS set_updated_at ON quick_replies;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON quick_replies
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ############################################################
-- ##  036_conversation_contact_dedup.sql
-- ############################################################

-- ============================================================
-- 036_conversation_contact_dedup
--
-- Prevent the same contact from fragmenting into multiple
-- conversations within one account (issue #363).
--
-- The inbound webhook and the public-API resolver both follow a
-- "one conversation per (account, contact)" convention, but that
-- convention was only ever enforced in application code with a
-- `.single()` / `.maybeSingle()` lookup and no DB constraint. Two
-- problems compounded:
--
--   1. A race (Meta retries a delivery, or a batch delivers two
--      messages that fan out to concurrent `after()` runs) let two
--      inserts both miss the lookup and create two conversations —
--      unlike contacts (migration 022) there was no unique index and
--      no unique-violation backstop.
--   2. Once ≥2 conversations existed for a contact, the `.single()`
--      lookup errored on *every* subsequent inbound message, so the
--      code fell through and created yet another conversation each
--      time — the duplication snowballed, which is what the reporter
--      saw (a wall of duplicate chats for one number).
--
-- This migration mirrors 022_contact_phone_dedup:
--   1. merges existing duplicate conversations into the oldest row,
--      re-pointing every conversation-scoped child first so nothing
--      is lost;
--   2. adds a UNIQUE index on (account_id, contact_id) — the
--      authoritative guarantee that covers every write path.
--
-- Idempotent. **No data loss** — duplicate conversations are merged,
-- not dropped: child rows (messages, message_reactions, deals,
-- flow_runs, notifications, ai_usage_log) are re-pointed to the
-- surviving (oldest) conversation before the losers are deleted.
-- ============================================================

-- 1) One-time (re-runnable) merge of existing duplicates.
--    SECURITY DEFINER so it can re-point rows across tables
--    regardless of the caller’s RLS; it only ever collapses
--    conversations that share the same (account_id, contact_id).
CREATE OR REPLACE FUNCTION public.merge_duplicate_conversations()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_group    RECORD;
  v_survivor UUID;
  v_losers   UUID[];
  v_all      UUID[];
  v_merged   INTEGER := 0;
BEGIN
  FOR v_group IN
    SELECT account_id,
           contact_id,
           array_agg(id ORDER BY created_at ASC, id ASC) AS ids,
           COALESCE(SUM(unread_count), 0)                AS total_unread
    FROM conversations
    GROUP BY account_id, contact_id
    HAVING count(*) > 1
  LOOP
    v_all      := v_group.ids;
    v_survivor := v_all[1];
    v_losers   := v_all[2:array_length(v_all, 1)];

    -- Re-point every conversation-scoped child from the losers onto
    -- the survivor. None of these carry a conversation-scoped unique
    -- constraint (message_id is intentionally non-unique — see
    -- migration 009), so a plain UPDATE is safe. Doing this BEFORE the
    -- delete is what saves the ON DELETE CASCADE children (messages,
    -- message_reactions, notifications) from being removed with the
    -- loser conversations.
    UPDATE messages          SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE message_reactions SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE deals             SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE flow_runs         SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE notifications     SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE ai_usage_log      SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);

    -- Roll the merged unread counts onto the survivor and re-derive
    -- its last-message summary from the now-complete message set, so
    -- the surviving thread reflects the full history.
    UPDATE conversations c
    SET unread_count      = v_group.total_unread,
        last_message_text = lm.content_text,
        last_message_at   = lm.created_at,
        updated_at        = NOW()
    FROM (
      SELECT content_text, created_at
      FROM messages
      WHERE conversation_id = v_survivor
      ORDER BY created_at DESC
      LIMIT 1
    ) lm
    WHERE c.id = v_survivor;

    -- Survivor may have no messages at all (edge case). Still fold in
    -- the merged unread count in that case.
    UPDATE conversations
    SET unread_count = v_group.total_unread,
        updated_at   = NOW()
    WHERE id = v_survivor
      AND NOT EXISTS (SELECT 1 FROM messages WHERE conversation_id = v_survivor);

    DELETE FROM conversations WHERE id = ANY(v_losers);

    v_merged := v_merged + COALESCE(array_length(v_losers, 1), 0);
  END LOOP;

  RETURN v_merged;
END;
$$;

ALTER FUNCTION public.merge_duplicate_conversations() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.merge_duplicate_conversations() FROM PUBLIC;

-- Collapse whatever duplicates exist right now.
SELECT public.merge_duplicate_conversations();

-- 2) Authoritative guarantee: one conversation per (account, contact).
--    Every write path (inbound webhook, public-API resolver) now has a
--    DB-level backstop, and its unique-violation handling can re-resolve
--    the winning row instead of compounding duplicates.
CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_account_contact
  ON conversations (account_id, contact_id);

-- ############################################################
-- ##  037_attribution.sql
-- ############################################################

-- ============================================================
-- 037_attribution
--
-- Record where every lead came from.
--
-- Until now a contact carried no notion of origin: a lead that
-- arrived from a paid Click-to-WhatsApp ad was indistinguishable
-- from someone who typed the number off a business card. That makes
-- the obvious marketing questions unanswerable — what did this lead
-- cost, which campaign is actually producing sales, what is the ROI.
--
-- Meta already hands us the answer and we were dropping it on the
-- floor: an inbound message that originated from a Click-to-WhatsApp
-- ad carries a `referral` object whose `source_id` is the **ad id**
-- (plus `ctwa_clid`, the ad headline and the ad’s URL). The webhook
-- never read that field. This migration gives it somewhere to live.
--
-- Two places, on purpose:
--
--   1. `contacts.source*` — the **first touch**, denormalised onto the
--      contact so the common queries ("leads from campaign X this
--      month", "how many organic leads") are a plain indexed filter.
--      Written once and never overwritten: the campaign that earned
--      the lead keeps the credit even if the person later clicks
--      another ad.
--
--   2. `attribution_events` — an append-only log of **every** touch.
--      It costs almost nothing and buys two things the denormalised
--      columns cannot: re-attribution (at webhook time we only know
--      the ad id — the campaign it belongs to is resolved later
--      against the Marketing API) and a path to multi-touch
--      attribution without another migration.
--
-- `campaign_id` is deliberately nullable and untyped (TEXT, the Meta
-- id) — it is filled in asynchronously by the ads sync, which does
-- not exist yet. Nothing here depends on the ads tables, so this
-- migration stands on its own.
--
-- RLS: reads for any member; no client writes. Rows are created by
-- the webhook through the service-role client, exactly like messages.
-- ============================================================

-- ============================================================
-- FIRST-TOUCH COLUMNS ON contacts
-- ============================================================
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'unknown',
  -- Meta ad id (referral.source_id). Kept even after the campaign is
  -- resolved so we can re-resolve if the mapping ever changes.
  ADD COLUMN IF NOT EXISTS source_ad_id TEXT,
  -- Filled in by the ads sync once ad -> campaign is resolved.
  ADD COLUMN IF NOT EXISTS source_campaign_id TEXT,
  -- Raw referral / link payload, for debugging and for fields we do
  -- not promote to columns (headline, media type, utm bag, ...).
  ADD COLUMN IF NOT EXISTS source_meta JSONB,
  ADD COLUMN IF NOT EXISTS source_captured_at TIMESTAMPTZ;

-- Keep the vocabulary closed but not an enum — a fork adding a source
-- should only have to touch this CHECK and the matching TS constant
-- in src/lib/attribution/sources.ts.
ALTER TABLE contacts DROP CONSTRAINT IF EXISTS contacts_source_check;
ALTER TABLE contacts ADD CONSTRAINT contacts_source_check
  CHECK (source IN (
    'meta_ads',    -- Click-to-WhatsApp ad (captured automatically)
    'google_ads',  -- Google Ads (via a tracked link or set by hand)
    'organic',     -- wrote in on their own
    'web',         -- website / landing page
    'referral',    -- word of mouth
    'manual',      -- created by an agent (import, typed in)
    'other',
    'unknown'      -- not classified yet
  ));

CREATE INDEX IF NOT EXISTS idx_contacts_account_source
  ON contacts(account_id, source);

-- Partial: only attributed contacts participate in campaign rollups.
CREATE INDEX IF NOT EXISTS idx_contacts_account_campaign
  ON contacts(account_id, source_campaign_id, created_at DESC)
  WHERE source_campaign_id IS NOT NULL;

-- Lets the ads sync find contacts whose ad has not been mapped to a
-- campaign yet without scanning the whole table.
CREATE INDEX IF NOT EXISTS idx_contacts_unresolved_ad
  ON contacts(account_id, source_ad_id)
  WHERE source_ad_id IS NOT NULL AND source_campaign_id IS NULL;

-- ============================================================
-- ATTRIBUTION EVENT LOG
-- ============================================================
CREATE TABLE IF NOT EXISTS attribution_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  -- WhatsApp message id that carried the referral. Also the dedup key
  -- (see the unique index below).
  wamid TEXT,
  source TEXT NOT NULL DEFAULT 'unknown'
    CHECK (source IN (
      'meta_ads', 'google_ads', 'organic', 'web',
      'referral', 'manual', 'other', 'unknown'
    )),
  ad_id TEXT,
  campaign_id TEXT,
  ctwa_clid TEXT,
  headline TEXT,
  source_url TEXT,
  raw JSONB,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Meta retries webhook deliveries, and a retry replays the same
-- message id. Without this the same ad click would be logged twice
-- and inflate every "leads per campaign" count. Partial because
-- non-webhook sources (a tracked link, a manual reclassification)
-- have no wamid.
CREATE UNIQUE INDEX IF NOT EXISTS idx_attribution_events_wamid
  ON attribution_events(account_id, wamid)
  WHERE wamid IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_attribution_events_account_time
  ON attribution_events(account_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_attribution_events_contact
  ON attribution_events(contact_id, occurred_at DESC);

-- Work queue for the ads sync: events whose ad is not mapped yet.
CREATE INDEX IF NOT EXISTS idx_attribution_events_unresolved
  ON attribution_events(account_id, ad_id)
  WHERE ad_id IS NOT NULL AND campaign_id IS NULL;

ALTER TABLE attribution_events ENABLE ROW LEVEL SECURITY;

-- SELECT: any member (viewer+) — this is reporting data.
-- No INSERT/UPDATE/DELETE policy: the webhook and the ads sync write
-- through the service-role client, which bypasses RLS. Keeping the
-- log append-only from the client’s point of view means a compromised
-- browser session cannot rewrite attribution history.
DROP POLICY IF EXISTS attribution_events_select ON attribution_events;
CREATE POLICY attribution_events_select ON attribution_events FOR SELECT
  USING (is_account_member(account_id));

-- ============================================================
-- TEACH THE TAG FILTER ABOUT SOURCES
--
-- The Contacts page resolves its tag filter server-side through
-- `filter_contacts_by_tags` (migration 025) so a tag covering many
-- contacts can’t truncate the result or break the total count. The
-- new source filter has to go through the same function: applying it
-- client-side on top of an already-paginated result would filter
-- *within* the current page and report a total that doesn’t match
-- what’s shown.
--
-- Adding a defaulted 5th parameter cannot be done with CREATE OR
-- REPLACE — it produces an overload, and then the existing 4-argument
-- calls become ambiguous ("function is not unique"). So drop the old
-- signature first. Idempotent: the DROP is a no-op on re-run.
-- ============================================================
DROP FUNCTION IF EXISTS public.filter_contacts_by_tags(UUID[], TEXT, INT, INT);

CREATE OR REPLACE FUNCTION public.filter_contacts_by_tags(
  p_tag_ids UUID[],
  p_search TEXT DEFAULT NULL,
  p_limit INT DEFAULT 25,
  p_offset INT DEFAULT 0,
  p_source TEXT DEFAULT NULL
)
RETURNS TABLE (contact contacts, total_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH matched AS (
    -- Distinct contacts having ANY of the selected tags (OR),
    -- narrowed by the same name/phone/email search as the list and,
    -- when given, by lead source (AND — it narrows, it doesn’t widen).
    SELECT DISTINCT c.id, c.created_at
    FROM contacts c
    JOIN contact_tags ct ON ct.contact_id = c.id
    WHERE ct.tag_id = ANY(p_tag_ids)
      AND (p_source IS NULL OR c.source = p_source)
      AND (
        p_search IS NULL
        OR c.name ILIKE '%' || p_search || '%'
        OR c.phone ILIKE '%' || p_search || '%'
        OR c.email ILIKE '%' || p_search || '%'
      )
  ),
  page AS (
    -- count(*) OVER() is evaluated before LIMIT, so it is the full
    -- match total regardless of the page being returned.
    SELECT id, count(*) OVER() AS total_count
    FROM matched
    ORDER BY created_at DESC, id
    LIMIT p_limit OFFSET p_offset
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY c.created_at DESC, c.id;
$$;

ALTER FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) TO authenticated;

-- ############################################################
-- ##  038_ad_platforms.sql
-- ############################################################

-- ============================================================
-- 038_ad_platforms
--
-- Connect an ad account, sync its campaigns and daily spend, and
-- resolve the ad ids captured by migration 037 into campaigns.
--
-- Four tables, each doing one job:
--
--   ad_accounts     — the connection (one per platform per account).
--                     Token is encrypted the same way whatsapp_config
--                     encrypts its access token (AES-GCM, see
--                     src/lib/whatsapp/encryption.ts) — same threat
--                     model: a row leak (backup, RLS bug) must not
--                     hand over a live credential.
--
--   ad_campaigns    — one row per Meta campaign (or a manually-added
--                     row for a platform with no API, e.g. Google).
--                     `is_manual` distinguishes the two so the UI
--                     knows whether "spend" is synced or typed in.
--
--   ad_entities     — the ad -> campaign map. This is the missing
--                     link: attribution_events and contacts only ever
--                     learn an *ad* id from the webhook referral; nothing
--                     in the WhatsApp API says what campaign that ad
--                     belongs to. The sync asks the Marketing API and
--                     stores the answer here, once per ad, so campaign
--                     rollups don’t need a live API call per lead.
--
--   ad_metrics_daily — one row per campaign per day: spend, impressions,
--                     clicks. UNIQUE(campaign_id, date) makes the sync
--                     idempotent — re-running it for a date range
--                     overwrites that day’s numbers instead of adding
--                     a second copy, which matters because Meta revises
--                     a day’s spend for a short window after it ends.
--
-- All four are account-scoped and RLS-gated the same way as every
-- other table since migration 017: is_account_member(account_id) for
-- reads, admin+ for anything that changes the connection or campaign
-- list. Nothing here is client-writable for ad_metrics_daily except
-- manual entries — the API sync writes through the service-role
-- client, same as the WhatsApp webhook.
-- ============================================================

-- ============================================================
-- AD ACCOUNTS (the connection)
-- ============================================================
CREATE TABLE IF NOT EXISTS ad_accounts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('meta', 'google', 'other')),
  -- Meta: "act_<id>". Free-form for other platforms.
  external_id TEXT NOT NULL,
  name TEXT NOT NULL,
  -- The currency Meta (or the operator, for manual platforms) reports
  -- spend in. Compared against accounts.default_currency at read time
  -- to decide whether ROI can be shown as a number or only as a
  -- warning — there is no FX conversion (migration 021’s precedent).
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  -- NULL for a manual-only platform (nothing to authenticate).
  access_token_encrypted TEXT,
  token_expires_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'connected'
    CHECK (status IN ('connected', 'disconnected', 'error')),
  -- Human-readable detail on the last sync/connect failure, shown in
  -- Settings. NULL when status = ’connected’ and nothing has failed.
  last_error TEXT,
  last_synced_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, platform, external_id)
);

CREATE INDEX IF NOT EXISTS idx_ad_accounts_account
  ON ad_accounts(account_id);

ALTER TABLE ad_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_accounts_select ON ad_accounts;
CREATE POLICY ad_accounts_select ON ad_accounts FOR SELECT
  USING (is_account_member(account_id));

-- Connecting/editing/removing an ad platform is an account-wide
-- setting, same bar as whatsapp_config and api_keys: admin+.
DROP POLICY IF EXISTS ad_accounts_insert ON ad_accounts;
CREATE POLICY ad_accounts_insert ON ad_accounts FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ad_accounts_update ON ad_accounts;
CREATE POLICY ad_accounts_update ON ad_accounts FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ad_accounts_delete ON ad_accounts;
CREATE POLICY ad_accounts_delete ON ad_accounts FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ============================================================
-- CAMPAIGNS
-- ============================================================
CREATE TABLE IF NOT EXISTS ad_campaigns (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  ad_account_id UUID NOT NULL REFERENCES ad_accounts(id) ON DELETE CASCADE,
  -- Meta campaign id for a synced row. For a manually-added campaign
  -- (Google, a bare tracked link — Phase 3) this is operator-chosen
  -- text, namespaced by ad_account_id so it can’t collide with a real
  -- Meta id.
  external_id TEXT NOT NULL,
  name TEXT NOT NULL,
  objective TEXT,
  effective_status TEXT,
  daily_budget NUMERIC(12,2),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  -- True for a campaign the operator typed in rather than one the
  -- Meta sync discovered — drives "Sync" vs "Edit spend" in the UI.
  is_manual BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (ad_account_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_ad_campaigns_account
  ON ad_campaigns(account_id);
CREATE INDEX IF NOT EXISTS idx_ad_campaigns_ad_account
  ON ad_campaigns(ad_account_id);

ALTER TABLE ad_campaigns ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_campaigns_select ON ad_campaigns;
CREATE POLICY ad_campaigns_select ON ad_campaigns FOR SELECT
  USING (is_account_member(account_id));

-- Only manual campaigns are ever client-inserted (a synced campaign
-- is created by the service-role sync). The CHECK enforces that at
-- the database level rather than trusting the client not to lie.
DROP POLICY IF EXISTS ad_campaigns_insert ON ad_campaigns;
CREATE POLICY ad_campaigns_insert ON ad_campaigns FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin') AND is_manual = TRUE);

DROP POLICY IF EXISTS ad_campaigns_update ON ad_campaigns;
CREATE POLICY ad_campaigns_update ON ad_campaigns FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ad_campaigns_delete ON ad_campaigns;
CREATE POLICY ad_campaigns_delete ON ad_campaigns FOR DELETE
  USING (is_account_member(account_id, 'admin') AND is_manual = TRUE);

-- ============================================================
-- AD -> CAMPAIGN MAP
--
-- One row per ad the sync has seen, whether or not it resolved. A
-- failed resolution (deleted ad, permissions issue) still gets a row
-- with campaign_id = NULL and last_error set, so the sync doesn’t
-- retry the same broken ad on every run.
-- ============================================================
CREATE TABLE IF NOT EXISTS ad_entities (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  ad_account_id UUID NOT NULL REFERENCES ad_accounts(id) ON DELETE CASCADE,
  ad_id TEXT NOT NULL,
  ad_name TEXT,
  adset_id TEXT,
  adset_name TEXT,
  campaign_id UUID REFERENCES ad_campaigns(id) ON DELETE SET NULL,
  last_error TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, ad_id)
);

CREATE INDEX IF NOT EXISTS idx_ad_entities_campaign
  ON ad_entities(campaign_id);

ALTER TABLE ad_entities ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_entities_select ON ad_entities;
CREATE POLICY ad_entities_select ON ad_entities FOR SELECT
  USING (is_account_member(account_id));

-- No client write policy — populated exclusively by the sync through
-- the service-role client, like attribution_events.

-- ============================================================
-- DAILY METRICS
-- ============================================================
CREATE TABLE IF NOT EXISTS ad_metrics_daily (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  spend NUMERIC(12,2) NOT NULL DEFAULT 0,
  impressions BIGINT NOT NULL DEFAULT 0,
  clicks BIGINT NOT NULL DEFAULT 0,
  -- Meta’s own count of conversations started from this campaign
  -- (the `actions` insight, type onsite_conversion.messaging_conversation_started_7d).
  -- Kept alongside the CRM’s own contact count rather than merged with
  -- it — the two use different attribution windows and will not
  -- always agree; showing both is more honest than picking one.
  messaging_started INTEGER,
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  origin TEXT NOT NULL DEFAULT 'api' CHECK (origin IN ('api', 'manual')),
  raw JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (campaign_id, date)
);

CREATE INDEX IF NOT EXISTS idx_ad_metrics_daily_account_date
  ON ad_metrics_daily(account_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_ad_metrics_daily_campaign_date
  ON ad_metrics_daily(campaign_id, date DESC);

ALTER TABLE ad_metrics_daily ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_metrics_daily_select ON ad_metrics_daily;
CREATE POLICY ad_metrics_daily_select ON ad_metrics_daily FOR SELECT
  USING (is_account_member(account_id));

-- Manual entry (a Google campaign’s spend, typed in) is the one
-- client-writable path; API-synced rows come from the service-role
-- sync and bypass RLS entirely.
DROP POLICY IF EXISTS ad_metrics_daily_insert ON ad_metrics_daily;
CREATE POLICY ad_metrics_daily_insert ON ad_metrics_daily FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin') AND origin = 'manual');

DROP POLICY IF EXISTS ad_metrics_daily_update ON ad_metrics_daily;
CREATE POLICY ad_metrics_daily_update ON ad_metrics_daily FOR UPDATE
  USING (is_account_member(account_id, 'admin') AND origin = 'manual');

DROP POLICY IF EXISTS ad_metrics_daily_delete ON ad_metrics_daily;
CREATE POLICY ad_metrics_daily_delete ON ad_metrics_daily FOR DELETE
  USING (is_account_member(account_id, 'admin') AND origin = 'manual');

-- ############################################################
-- ##  039_deal_closed_at.sql
-- ############################################################

-- ============================================================
-- 039_deal_closed_at
--
-- Add `deals.closed_at`, set exactly once when a deal is marked
-- won/lost, and never touched again by ordinary edits.
--
-- Why this can’t reuse `updated_at`: `updated_at` moves every time a
-- deal is edited — renaming a won deal, fixing a typo in its notes,
-- reassigning it to another rep, all bump it. `pipeline-analytics.tsx`
-- already leans on it as a "closed this month" proxy, which is
-- approximately right for a quiet deal but silently wrong the moment
-- someone touches a closed deal for an unrelated reason.
--
-- The ROI work about to land (src/lib/ads/roi.ts) makes this exact:
-- it sums the value of won deals attributed to a campaign, filtered
-- to a date range. Using `updated_at` there would let an unrelated
-- edit shift a deal’s revenue into a different month’s ROI, or in/out
-- of the requested range entirely. `closed_at` is the one column that
-- only ever means "when this deal was decided".
--
-- Backfill: for the existing ’won’/’lost’ rows, `updated_at` is the
-- best available approximation of when they closed (better than
-- `created_at`, which is when the deal was opened, or NULL, which
-- would exclude every historical deal from every ROI query until it’s
-- next touched). New closes get the accurate value going forward from
-- the write sites this migration’s companion code change updates.
-- ============================================================

ALTER TABLE deals ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;

UPDATE deals
SET closed_at = updated_at
WHERE status IN ('won', 'lost') AND closed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_deals_account_closed_at
  ON deals(account_id, closed_at)
  WHERE closed_at IS NOT NULL;

-- ############################################################
-- ##  040_tracked_links.sql
-- ############################################################

-- ============================================================
-- 040_tracked_links
--
-- Attribution for channels that don’t hand us a referral of their
-- own: Google Ads, a landing page, a printed flyer. Meta gives us an
-- ad id on the first inbound message for free (migration 037); none
-- of these do. A tracked link is how we get the same signal manually:
-- `crm.example.com/l/<slug>` redirects to a pre-filled
-- `wa.me/<number>?text=...` whose text carries a short opaque code
-- (`[#a1b2c3]`, see src/lib/attribution/ref-token.ts). The webhook
-- looks for that code on the first message when there’s no Meta
-- referral, and attributes the lead the same way (migration 037’s
-- `attribution_events` + `contacts.source*`, first-touch).
--
-- `slug` doubles as the code embedded in the message — one identifier,
-- not two — and is globally unique (not per-account) because the
-- public /l/<slug> route has no account context to scope by; it has
-- to find the right account from the slug alone.
--
-- `campaign_id` is optional: a link can point at a specific manually
-- entered campaign (so its clicks/leads roll into that campaign’s ROI)
-- or stand alone as a bare source label with no campaign underneath
-- (e.g. a generic "organic" link for a print flyer).
--
-- No FK to whatsapp_config for the destination number: wacrm stores
-- no display_phone_number column (it’s fetched live from Meta when
-- needed), and the redirect route must not depend on a live Meta call
-- to stay fast and available. The operator enters the number once,
-- same as they would when generating a wa.me link by hand.
-- ============================================================

CREATE TABLE IF NOT EXISTS tracked_links (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('google_ads', 'web', 'organic', 'other')),
  campaign_id UUID REFERENCES ad_campaigns(id) ON DELETE SET NULL,
  -- E.164, digits-only preferred (the redirect builds wa.me/<this>).
  whatsapp_number TEXT NOT NULL,
  message_template TEXT NOT NULL DEFAULT '',
  clicks INTEGER NOT NULL DEFAULT 0,
  last_clicked_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tracked_links_account
  ON tracked_links(account_id);
CREATE INDEX IF NOT EXISTS idx_tracked_links_campaign
  ON tracked_links(campaign_id)
  WHERE campaign_id IS NOT NULL;

ALTER TABLE tracked_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tracked_links_select ON tracked_links;
CREATE POLICY tracked_links_select ON tracked_links FOR SELECT
  USING (is_account_member(account_id));

-- Creating/editing/removing a tracked link is a workspace setting,
-- same bar as ad_campaigns: admin+.
DROP POLICY IF EXISTS tracked_links_insert ON tracked_links;
CREATE POLICY tracked_links_insert ON tracked_links FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS tracked_links_update ON tracked_links;
CREATE POLICY tracked_links_update ON tracked_links FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS tracked_links_delete ON tracked_links;
CREATE POLICY tracked_links_delete ON tracked_links FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- The public redirect route reads by slug with the service-role
-- client (no session — a customer clicking the link isn’t signed in),
-- so it bypasses RLS entirely; the SELECT policy above is only what a
-- signed-in dashboard user sees.

-- ============================================================
-- ATOMIC CLICK COUNTER
--
-- The redirect route has no session and no read-modify-write step to
-- spare — supabase-js has no `clicks = clicks + 1` update expression,
-- and a JS-side read-then-write would race two simultaneous clicks
-- (a real possibility right when an ad goes live). A single UPDATE
-- does the increment atomically; SECURITY DEFINER so the service-role
-- caller doesn’t need a bespoke RLS carve-out just for this counter.
-- ============================================================
CREATE OR REPLACE FUNCTION public.increment_tracked_link_clicks(p_link_id UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE tracked_links
  SET clicks = clicks + 1, last_clicked_at = NOW()
  WHERE id = p_link_id;
$$;

ALTER FUNCTION public.increment_tracked_link_clicks(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.increment_tracked_link_clicks(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_tracked_link_clicks(UUID) TO service_role;

-- ############################################################
-- ##  041_deal_assignment.sql
-- ############################################################

-- ============================================================
-- 041_deal_assignment
--
-- Notify a teammate when a deal is assigned to them — the deal-side
-- counterpart to `notify_conversation_assigned` (migration 027).
--
-- Two differences from that trigger, both from how the two tables are
-- shaped:
--
--   1. `conversations.assigned_agent_id` stores an `auth.users.id`
--      directly, so that trigger uses NEW.assigned_agent_id as
--      notifications.user_id as-is. `deals.assigned_to` instead
--      references `profiles(id)` (migration 002), so this trigger
--      resolves it to the assignee’s `profiles.user_id` first — that’s
--      the id `notifications.user_id` (an auth.users FK) actually needs.
--
--   2. No `deal_id` column is added to `notifications`. The click
--      handler on the Notifications page already deep-links via
--      `conversation_id` when present and otherwise just marks the row
--      read without navigating (see notifications/page.tsx) — this
--      trigger reuses that existing column when the deal happens to
--      have a linked conversation, rather than growing the schema for
--      a dedicated deals deep-link.
-- ============================================================

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned'));

CREATE OR REPLACE FUNCTION notify_deal_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_assignee_user_id UUID;
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_to IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.assigned_to IS NULL
       OR NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to THEN
      RETURN NEW;
    END IF;
  END IF;

  SELECT user_id INTO v_assignee_user_id FROM profiles WHERE id = NEW.assigned_to;
  -- assigned_to pointing at no resolvable profile (stale FK, cross-account
  -- data) — nothing sane to notify.
  IF v_assignee_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Skip self-assignment — nothing to notify the agent about.
  IF auth.uid() IS NOT NULL AND auth.uid() = v_assignee_user_id THEN
    RETURN NEW;
  END IF;

  IF NEW.contact_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
    FROM contacts WHERE id = NEW.contact_id;
  END IF;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
  END IF;

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body
  ) VALUES (
    NEW.account_id,
    v_assignee_user_id,
    'deal_assigned',
    NEW.conversation_id,
    NEW.contact_id,
    auth.uid(),
    'New deal assigned',
    COALESCE(v_actor_name, 'Someone') || ' assigned you a deal: ' ||
      COALESCE(NULLIF(NEW.title, ''), 'Untitled deal') ||
      CASE WHEN v_contact_name IS NOT NULL THEN ' (' || v_contact_name || ')' ELSE '' END
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never let a notification failure block the assignment itself.
  RAISE WARNING 'Failed to create deal-assignment notification for deal %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION notify_deal_assigned() OWNER TO postgres;

DROP TRIGGER IF EXISTS on_deal_assigned ON deals;
CREATE TRIGGER on_deal_assigned
  AFTER INSERT OR UPDATE OF assigned_to ON deals
  FOR EACH ROW EXECUTE FUNCTION notify_deal_assigned();

-- ############################################################
-- ##  042_ads_hardening.sql
-- ############################################################

-- ============================================================
-- 042_ads_hardening
--
-- Three corrections to the ads subsystem (037-041), all found by
-- reviewing the code rather than by it failing — because each one only
-- misbehaves once a day has passed, which same-day testing never sees.
--
--   1. Retry bookkeeping for ad resolution. Migration 038’s comment
--      claimed a failed resolution "doesn’t retry the same broken ad on
--      every run" — true, but it never retries it *at all*, because the
--      sync skipped any ad_id that had a row in ad_entities regardless
--      of why. A transient Graph API error, a rate-limit, or the very
--      common "ad resolved but its campaign isn’t synced yet" therefore
--      stranded that ad permanently: its contacts kept
--      source_campaign_id = NULL and never appeared in the campaign’s
--      leads or revenue. `attempts` + `last_attempt_at` let the sync
--      back off and give up deliberately instead of by accident.
--
--   2. The ad account’s own timezone. Meta reports insight dates in the
--      ad account’s timezone, the operator reads the /campaigns page in
--      the browser’s, and the server writes in its own — three clocks
--      that will not always agree. Storing the one Meta uses lets
--      Settings show the mismatch instead of quietly presenting numbers
--      that look off by a day for no visible reason.
--
--   3. A missing WITH CHECK. `ad_metrics_daily_update` (038) restricts
--      which rows an admin may update but not what they may write, so
--      an API-synced row could be flipped to origin = ’manual’ and
--      hand-edited. The INSERT policy already enforces manual-only;
--      this makes UPDATE agree with it.
-- ============================================================

-- ============================================================
-- 1. RETRY BOOKKEEPING
--
-- `resolved_at` keeps meaning "when this ad actually resolved" — it is
-- not overloaded as "when we last tried", which is what
-- `last_attempt_at` is for. Existing rows start at 0 attempts so they
-- get a fresh chance under the new policy: rows stranded by the old
-- behaviour are exactly the ones worth retrying once this ships.
-- ============================================================
ALTER TABLE ad_entities
  ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_attempt_at TIMESTAMPTZ;

-- The sync’s per-run scan is "unresolved ads for this account". Partial
-- index because resolved rows are the vast majority over time and are
-- never scanned by it.
CREATE INDEX IF NOT EXISTS idx_ad_entities_unresolved
  ON ad_entities(account_id)
  WHERE campaign_id IS NULL;

-- ============================================================
-- 2. AD ACCOUNT TIMEZONE
--
-- From Meta’s `timezone_name` on the ad account (e.g. ’America/Lima’).
-- Nullable: manual platforms (Google, other) have no such concept, and
-- Meta accounts connected before this migration only fill it on their
-- next reconnect.
-- ============================================================
ALTER TABLE ad_accounts
  ADD COLUMN IF NOT EXISTS timezone TEXT;

-- ============================================================
-- 3. MANUAL-ONLY WRITES ON UPDATE
-- ============================================================
DROP POLICY IF EXISTS ad_metrics_daily_update ON ad_metrics_daily;
CREATE POLICY ad_metrics_daily_update ON ad_metrics_daily FOR UPDATE
  USING (is_account_member(account_id, 'admin') AND origin = 'manual')
  WITH CHECK (is_account_member(account_id, 'admin') AND origin = 'manual');

-- ############################################################
-- ##  043_account_branding.sql
-- ############################################################

-- ============================================================
-- 043_account_branding
--
-- Per-account branding: a logo and a display name that replace the
-- hardcoded product mark in the sidebar and the browser tab.
--
-- Before this, the sidebar rendered a fixed lucide glyph plus the
-- i18n string `Sidebar.title` ("CRM Template for WhatsApp"), and the
-- browser tab always read "wacrm". Neither came from the database, so
-- a single deployment serving several client accounts showed every one
-- of them the same generic mark. This adds the two columns the app
-- needs to white-label itself per account.
--
-- Both columns are nullable and NULL means "no branding configured",
-- which is what every existing row gets. That is deliberate: a NULL
-- keeps the current hardcoded behaviour byte for byte, so this
-- migration cannot change what an existing install looks like.
--
-- `brand_name` is written together with `accounts.name` by the
-- settings UI (one visible field writes both). `name` stays the
-- account identity used by invitations and the members list;
-- `brand_name` doubles as the unambiguous "this account opted into
-- branding" flag, which the server needs because it cannot run the
-- clients heuristic of comparing the account name against the users
-- own full name.
--
-- RLS on accounts: no change needed. The existing `accounts_update`
-- policy (017) already restricts writes to admins+, which is exactly
-- who should change an account-wide setting. Storage RLS is a
-- different matter and is defined below.
--
-- Idempotent - safe to re-run.
-- ============================================================

-- ============================================================
-- 1. Branding columns on accounts
-- ============================================================
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS brand_name TEXT;

-- Bounded so the sidebar and the browser tab cannot be blown out by a
-- pasted essay. The lower bound of 1 matters as much as the upper one:
-- it forces the UI to write NULL rather than an empty string, keeping
-- "no branding" a single representable state instead of two.
ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_brand_name_len;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_brand_name_len
  CHECK (brand_name IS NULL OR char_length(brand_name) BETWEEN 1 AND 60);

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS logo_url TEXT;

-- Defence in depth only - the app writes this from getPublicUrl(), so
-- the shape is already controlled. The check exists so a hand-edited
-- row cannot put something that is not a URL into an attribute that
-- ends up in an <img src> and a <link rel="icon">. Plain http is
-- allowed because local Supabase serves storage over
-- http://127.0.0.1:54321.
ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_logo_url_shape;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_logo_url_shape
  CHECK (logo_url IS NULL OR logo_url ~ '^https?://');

-- ============================================================
-- 2. brand-assets storage bucket
--
-- Mirrors `chat-media` (migration 023) and its account-scoped path
-- convention:
--
--   brand-assets/account-<account_id>/<timestamp>-<basename>.<ext>
--
-- Public, because the logo is also served as the browser favicon and
-- inside an <img> on every dashboard page - a signed URL would expire
-- and break the tab icon.
--
-- 1 MB, far below the 16 MB media buckets: this renders at 32x32 as a
-- favicon and 32x32 in the sidebar, so anything larger is wasted bytes
-- on every page load.
--
-- No SVG in the MIME allow-list, on purpose. The bucket is public, so
-- an SVG opened at its own URL is rendered as a document by the
-- browser and can execute script in the Storage origin, which is
-- shared by every bucket of this Supabase project. PNG/JPEG/WebP cover
-- every logo a customer will bring, and raster files carry no script.
-- GIF is left out too - an animated favicon is not a feature.
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'brand-assets',
  'brand-assets',
  TRUE,
  1048576, -- 1 MB
  ARRAY[
    'image/png',
    'image/jpeg',
    'image/webp'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ============================================================
-- 3. Storage RLS - public reads, admin-only writes
--
-- Same account-scoped predicate as migration 023 (the first path
-- segment must be `account-<account_id>` for an account the caller
-- belongs to), plus a role filter that 023 does not have.
--
-- The role filter is the point: chat media is something any agent
-- sends all day, but the company logo is account-wide identity. An
-- agent who can attach a photo to a conversation should not be able to
-- replace the mark every colleague and every browser tab sees. This
-- mirrors `accounts_update` (017), which already limits the columns
-- themselves to admins+ - without it the two halves of the same
-- feature would disagree on who may change it.
--
-- Drop-then-create (Postgres has no CREATE POLICY IF NOT EXISTS).
-- ============================================================
DROP POLICY IF EXISTS "Brand assets are publicly readable" ON storage.objects;
CREATE POLICY "Brand assets are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'brand-assets');

DROP POLICY IF EXISTS "Admins can upload brand assets" ON storage.objects;
CREATE POLICY "Admins can upload brand assets"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role IN ('owner', 'admin')
    )
  );

DROP POLICY IF EXISTS "Admins can update brand assets" ON storage.objects;
CREATE POLICY "Admins can update brand assets"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role IN ('owner', 'admin')
    )
  );

DROP POLICY IF EXISTS "Admins can delete brand assets" ON storage.objects;
CREATE POLICY "Admins can delete brand assets"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role IN ('owner', 'admin')
    )
  );

-- ============================================================
-- 4. Refresh the PostgREST schema cache
--
-- PostgREST answers from a cached copy of the schema. Until it
-- reloads, selecting `brand_name` returns 42703 ("column does not
-- exist") even though the column is right there - which is how issue
-- #294 took down the whole account context once already, because a
-- failed select on `accounts` is not a degraded read, it is a thrown
-- error that blanks the profile.
--
-- This NOTIFY is asynchronous and therefore not a guarantee, so the
-- application code stays defensive as well (the branding read never
-- throws, and the auth hook retries with the legacy column list). This
-- just closes the window in the common case.
-- ============================================================
NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  044_meta_app_per_account.sql
-- ############################################################

-- ============================================================
-- 044_meta_app_per_account
--
-- Lets an account bring its own Meta app (App ID + App Secret)
-- instead of sharing the one deployment-wide app configured via
-- META_APP_ID / META_APP_SECRET in the environment.
--
-- Why this exists:
--   A client who owns their own Business Manager will not hand admin
--   access to their WABA to the agency’s Meta app — they connect
--   through their own app instead. Until now that meant a second
--   full deployment (its own Coolify service, its own env vars) per
--   such client. These columns let them configure their own app from
--   Settings on the SAME deployment.
--
-- All three columns are nullable except webhook_token:
--   meta_app_id / meta_app_secret_encrypted — NULL means "no app of
--     its own configured yet"; the webhook and template code fall
--     back to the deployment-wide META_APP_ID / META_APP_SECRET env
--     vars. This is what keeps every existing row (and therefore
--     every number in production today) working unchanged.
--   webhook_token — NOT NULL, backfilled below. This is the path
--     segment for this account’s dedicated webhook URL
--     (/api/whatsapp/webhook/<token>), which is what makes a
--     per-account app secret usable at all: Meta signs the whole
--     request body with the app secret, so the server has to know
--     which secret to check BEFORE it can trust anything in that
--     body — a URL segment is the only thing available at that
--     point. It is a routing token, not a bearer credential (the
--     HMAC signature is what actually authenticates), so it is
--     stored as plain, opaque text rather than hashed, the same way
--     phone_number_id is.
--
-- App secret is encrypted the same way whatsapp_config.access_token
-- already is (AES-256-GCM, see src/lib/whatsapp/encryption.ts) —
-- same threat model: a row leak must not hand over a live secret
-- that could be used to forge webhook deliveries.
--
-- Idempotent — safe to re-run.
-- ============================================================

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS meta_app_id TEXT,
  ADD COLUMN IF NOT EXISTS meta_app_secret_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS webhook_token TEXT;

-- Backfill existing rows with a unique token before the NOT NULL /
-- UNIQUE constraints below. gen_random_uuid() is built in since
-- PG13 (pgcrypto not required) and 001_initial_schema.sql already
-- relies on the same guarantee elsewhere.
UPDATE whatsapp_config
SET webhook_token = replace(gen_random_uuid()::text, '-', '')
WHERE webhook_token IS NULL;

ALTER TABLE whatsapp_config
  ALTER COLUMN webhook_token SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'whatsapp_config_webhook_token_key'
      AND conrelid = 'whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_webhook_token_key
      UNIQUE (webhook_token);
  END IF;
END $$;

-- Hot path for the per-account webhook route: look up the config by
-- token on every inbound delivery.
CREATE INDEX IF NOT EXISTS idx_whatsapp_config_webhook_token
  ON whatsapp_config (webhook_token);

-- Refresh PostgREST’s schema cache so the new columns are selectable
-- immediately — see migration 043’s note on issue #294 for why this
-- matters rather than being cosmetic.
NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  045_conversation_owner_delete.sql
-- ############################################################

-- ============================================================
-- Conversation deletion: restrict to the account owner, and stop
-- linked deals from blocking it.
--
-- Two independent problems, both on the delete path.
--
-- 1. RLS was more permissive than anyone realised. 017 created
--
--      conversations_delete ... USING (is_account_member(account_id, ’agent’))
--
--    so any agent could already wipe a conversation. The dashboard
--    inbox talks to PostgREST directly from the browser
--    (conversation-list.tsx reads/writes via the browser client), so a
--    role check in a route handler would gate the button and nothing
--    else — the policy is the actual boundary. Deletion is
--    irreversible and takes the whole message history with it, so it
--    belongs with the other owner-only destructive operations
--    (canDeleteAccount / canTransferOwnership in lib/auth/roles.ts).
--
-- 2. deals.conversation_id was declared REFERENCES conversations(id)
--    with no ON DELETE action (001_initial_schema.sql), so Postgres
--    defaults to NO ACTION. Deleting a conversation that was ever
--    attached to a deal fails with:
--
--      ERROR 23503: update or delete on table "conversations" violates
--      foreign key constraint "deals_conversation_id_fkey" on table "deals"
--
--    Same class of bug 004 fixed for contacts, and the same fix: SET
--    NULL, not CASCADE. A deal is history — it holds its own value,
--    stage and close date, and losing it because someone tidied up an
--    old chat would be silent data loss. The column is already
--    nullable, so no DROP NOT NULL is needed here.
--
-- The rest of the conversation subtree already handles the delete:
-- messages / message_reactions / notifications CASCADE, and
-- flow_runs / ai_usage_log / attribution_events SET NULL. Engine-level
-- CASCADE does not run the child tables’ RLS, so tightening
-- conversations_delete is enough to gate the whole subtree.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ── conversations delete policy: agent -> owner ────────────────
DROP POLICY IF EXISTS conversations_delete ON conversations;

CREATE POLICY conversations_delete ON conversations
  FOR DELETE USING (is_account_member(account_id, 'owner'));

-- ── deals.conversation_id ──────────────────────────────────────
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'deals_conversation_id_fkey'
      AND conrelid = 'deals'::regclass
  ) THEN
    ALTER TABLE deals
      DROP CONSTRAINT deals_conversation_id_fkey;
  END IF;
END $$;

ALTER TABLE deals
  ADD CONSTRAINT deals_conversation_id_fkey
    FOREIGN KEY (conversation_id) REFERENCES conversations(id)
    ON DELETE SET NULL;

-- ############################################################
-- ##  046_fix_contact_merge_conversation_index.sql
-- ############################################################

-- ============================================================
-- 046_fix_contact_merge_conversation_index
--
-- `merge_duplicate_contacts()` (migration 022) has been broken since
-- migration 036 landed, and the breakage only shows up once BOTH are
-- applied — which is why it went unnoticed.
--
-- 022 collapses duplicate contacts by re-pointing their children onto
-- the survivor, conversations included:
--
--     UPDATE conversations SET contact_id = v_survivor
--      WHERE contact_id = ANY(v_losers);
--
-- 036 then added UNIQUE (account_id, contact_id) on conversations. So
-- the moment a contact group holds more than one conversation between
-- its members, that UPDATE drops a second conversation onto the same
-- contact and dies with 23505 — taking the whole merge with it:
--
--     duplicate key value violates unique constraint
--     "idx_conversations_account_contact"
--
-- The two migrations are individually correct and mutually exclusive in
-- effect. Merging contacts REQUIRES merging their conversations first;
-- 022 predates the constraint that made that mandatory.
--
-- This migration:
--   1. extracts the per-group merge into `merge_contact_group(uuid[])`,
--      which collapses the group’s conversations into one BEFORE
--      re-pointing it — the order the unique index demands;
--   2. rewrites `merge_duplicate_contacts()` to drive that core, so the
--      by-phone entry point behaves identically to before, minus the
--      crash.
--
-- `merge_contact_group` is deliberately callable on its own: contacts
-- written with an empty phone are exempt from the partial unique index
-- (022: `WHERE phone_normalized <> ’’`) and therefore invisible to the
-- by-phone grouping, so the only way to collapse them is by id.
--
-- Idempotent. **No data loss** — every conversation-scoped child is
-- re-pointed onto the surviving conversation before the losers are
-- deleted, so ON DELETE CASCADE never reaches a message.
-- ============================================================

-- ------------------------------------------------------------
-- Core: merge an explicit set of contacts into the oldest of them.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.merge_contact_group(p_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_all           UUID[];
  v_survivor      UUID;
  v_losers        UUID[];
  v_accounts      INTEGER;
  v_conv_survivor UUID;
  v_conv_unread   INTEGER;
BEGIN
  -- Oldest first: the survivor is the row every other write path already
  -- converges on (see findOrCreateConversation’s `order by created_at`).
  SELECT array_agg(id ORDER BY created_at ASC, id ASC)
    INTO v_all
    FROM contacts
   WHERE id = ANY(p_ids);

  IF v_all IS NULL OR array_length(v_all, 1) < 2 THEN
    RETURN 0;
  END IF;

  -- Refuse to merge across tenants. Nothing should ever call this with a
  -- mixed set, and silently collapsing two accounts’ contacts would be
  -- an unrecoverable tenancy breach — fail loudly instead.
  SELECT count(DISTINCT account_id) INTO v_accounts
    FROM contacts WHERE id = ANY(v_all);
  IF v_accounts > 1 THEN
    RAISE EXCEPTION 'merge_contact_group: refusing to merge contacts across % accounts', v_accounts;
  END IF;

  v_survivor := v_all[1];
  v_losers   := v_all[2:array_length(v_all, 1)];

  -- ---- conversations ---------------------------------------
  -- This block is the whole point of the migration. Re-pointing the
  -- losers’ conversations directly at the survivor violates
  -- idx_conversations_account_contact as soon as the group holds two,
  -- so collapse them into a single conversation FIRST, then move that
  -- one. Children are re-pointed before the delete so the cascade
  -- never takes a message with it.
  SELECT id INTO v_conv_survivor
    FROM conversations
   WHERE contact_id = ANY(v_all)
   ORDER BY created_at ASC, id ASC
   LIMIT 1;

  IF v_conv_survivor IS NOT NULL THEN
    SELECT COALESCE(SUM(unread_count), 0) INTO v_conv_unread
      FROM conversations WHERE contact_id = ANY(v_all);

    UPDATE messages          SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE message_reactions SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE deals             SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE flow_runs         SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE notifications     SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE ai_usage_log      SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);

    DELETE FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor;

    -- One conversation left in the group: now the re-point is safe.
    UPDATE conversations
       SET contact_id   = v_survivor,
           unread_count = v_conv_unread,
           updated_at   = NOW()
     WHERE id = v_conv_survivor;

    -- Re-derive the thread summary from the now-complete message set.
    UPDATE conversations c
       SET last_message_text = lm.content_text,
           last_message_at   = lm.created_at
      FROM (
        SELECT content_text, created_at
          FROM messages
         WHERE conversation_id = v_conv_survivor
         ORDER BY created_at DESC
         LIMIT 1
      ) lm
     WHERE c.id = v_conv_survivor;
  END IF;

  -- ---- every other contact-scoped child --------------------
  -- Unchanged from migration 022; these tables carry no contact-scoped
  -- unique constraint, so a plain re-point is safe.
  UPDATE contact_notes                 SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE deals                         SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE broadcast_recipients          SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE automation_logs               SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE automation_pending_executions SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);

  -- Conflict-guarded for UNIQUE(contact_id, tag_id).
  UPDATE contact_tags ct SET contact_id = v_survivor
    WHERE ct.contact_id = ANY(v_losers)
      AND NOT EXISTS (
        SELECT 1 FROM contact_tags s
        WHERE s.contact_id = v_survivor AND s.tag_id = ct.tag_id
      );
  DELETE FROM contact_tags WHERE contact_id = ANY(v_losers);

  -- Same guard for UNIQUE(contact_id, custom_field_id).
  UPDATE contact_custom_values cv SET contact_id = v_survivor
    WHERE cv.contact_id = ANY(v_losers)
      AND NOT EXISTS (
        SELECT 1 FROM contact_custom_values s
        WHERE s.contact_id = v_survivor AND s.custom_field_id = cv.custom_field_id
      );
  DELETE FROM contact_custom_values WHERE contact_id = ANY(v_losers);

  -- flow_runs has a partial UNIQUE on active runs per contact; move only
  -- non-active ones and let the FK NULL the rest.
  UPDATE flow_runs SET contact_id = v_survivor
    WHERE contact_id = ANY(v_losers) AND status <> 'active';

  DELETE FROM contacts WHERE id = ANY(v_losers);

  RETURN COALESCE(array_length(v_losers, 1), 0);
END;
$$;

ALTER FUNCTION public.merge_contact_group(UUID[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.merge_contact_group(UUID[]) FROM PUBLIC;

-- ------------------------------------------------------------
-- By-phone entry point, now driving the fixed core.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.merge_duplicate_contacts()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_group  RECORD;
  v_merged INTEGER := 0;
BEGIN
  FOR v_group IN
    SELECT array_agg(id ORDER BY created_at ASC, id ASC) AS ids
    FROM contacts
    WHERE phone_normalized <> ''
    GROUP BY account_id, phone_normalized
    HAVING count(*) > 1
  LOOP
    v_merged := v_merged + public.merge_contact_group(v_group.ids);
  END LOOP;

  RETURN v_merged;
END;
$$;

ALTER FUNCTION public.merge_duplicate_contacts() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.merge_duplicate_contacts() FROM PUBLIC;

-- Collapse whatever is mergeable right now (0 on a healthy DB).
SELECT public.merge_duplicate_contacts();

-- ############################################################
-- ##  047_owner_only_settings.sql
-- ############################################################

-- ============================================================
-- 047_owner_only_settings
--
-- Six settings sections move from admin+ to owner-only: Brand,
-- WhatsApp connection, Ad accounts, Team members, API keys, and
-- (client-side only — see below) Appearance.
--
-- Why: the agency runs one deployment for several client accounts.
-- The agency owner holds `owner` on every client account; the
-- client’s own staff hold `admin`. Until now `admin` was the actual
-- ceiling everywhere (RLS policies below, and the RPCs in 018), so a
-- client admin could already write API keys, WhatsApp credentials, or
-- swap the ad account straight from the browser console — a UI-only
-- gate would not have stopped that. This migration moves the real
-- ceiling to `owner` for the tables and RPCs that back those five
-- sections. Appearance is excluded here on purpose: the theme choice
-- lives in each browser’s localStorage
-- (src/components/settings/appearance-panel.tsx), never touches the
-- database, so there is nothing here to restrict — it’s hidden at the
-- UI layer only.
--
-- `accounts` needs a finer tool than a table-wide RLS bump: Deals &
-- currency (not on this list) writes `default_currency` straight from
-- the client (src/components/settings/deals-settings.tsx), so an
-- admin must keep write access to THAT column while losing it on
-- `brand_name` / `logo_url`. Postgres column-level GRANTs do this —
-- same mechanism migration 027 already uses to let any member UPDATE
-- `notifications.read_at` but nothing else.
--
-- LOCAL DEV NOTE: `supabase db reset` re-applies the CLI’s own
-- baseline `GRANT ALL ON ALL TABLES IN SCHEMA public` to
-- authenticated/anon/service_role AFTER replaying every migration —
-- that’s supabase-cli’s own safety net, unrelated to this file, and
-- it silently re-widens the REVOKE/GRANT below back to every column.
-- Production is unaffected: this bundle is pasted into the Supabase
-- Cloud SQL editor once (see docs/deploy/) and nothing runs after it.
-- To test the narrower grant locally after a `db reset`, re-run
-- section 5 below by hand as the last statement.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- ============================================================
-- 1. api_keys — admin+ -> owner
-- ============================================================
DROP POLICY IF EXISTS api_keys_insert ON api_keys;
CREATE POLICY api_keys_insert ON api_keys FOR INSERT
  WITH CHECK (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS api_keys_update ON api_keys;
CREATE POLICY api_keys_update ON api_keys FOR UPDATE
  USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS api_keys_delete ON api_keys;
CREATE POLICY api_keys_delete ON api_keys FOR DELETE
  USING (is_account_member(account_id, 'owner'));

-- ============================================================
-- 2. ad_accounts — admin+ -> owner
-- ============================================================
DROP POLICY IF EXISTS ad_accounts_insert ON ad_accounts;
CREATE POLICY ad_accounts_insert ON ad_accounts FOR INSERT
  WITH CHECK (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS ad_accounts_update ON ad_accounts;
CREATE POLICY ad_accounts_update ON ad_accounts FOR UPDATE
  USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS ad_accounts_delete ON ad_accounts;
CREATE POLICY ad_accounts_delete ON ad_accounts FOR DELETE
  USING (is_account_member(account_id, 'owner'));

-- Note: ad_campaigns / ad_metrics_daily (manual spend entry) are left
-- at admin+ on purpose — that’s day-to-day Campaigns page work, not a
-- settings-page action, and out of scope here.

-- ============================================================
-- 3. whatsapp_config — admin+ -> owner
-- ============================================================
DROP POLICY IF EXISTS whatsapp_config_insert ON whatsapp_config;
CREATE POLICY whatsapp_config_insert ON whatsapp_config FOR INSERT
  WITH CHECK (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS whatsapp_config_update ON whatsapp_config;
CREATE POLICY whatsapp_config_update ON whatsapp_config FOR UPDATE
  USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS whatsapp_config_delete ON whatsapp_config;
CREATE POLICY whatsapp_config_delete ON whatsapp_config FOR DELETE
  USING (is_account_member(account_id, 'owner'));

-- ============================================================
-- 4. account_invitations — admin+ -> owner (select + all)
-- ============================================================
DROP POLICY IF EXISTS account_invitations_select ON account_invitations;
CREATE POLICY account_invitations_select ON account_invitations FOR SELECT
  USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS account_invitations_modify ON account_invitations;
CREATE POLICY account_invitations_modify ON account_invitations FOR ALL
  USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));

-- ============================================================
-- 5. accounts — column-level grants
--
-- REVOKE-then-GRANT-a-subset is the only way to let `admin` keep
-- writing `default_currency` (Deals & currency, not owner-only) while
-- losing `brand_name` / `logo_url` (Brand, owner-only). The
-- `accounts_update` row policy (017) still requires admin+ to reach
-- any row at all; this narrows which COLUMNS that gets you.
--
-- brand_name / logo_url become unreachable through the user’s own
-- session entirely — even the owner now writes them through
-- /api/account/brand’s service-role client, not this grant. That
-- route is the only remaining path, which is what makes this a real
-- boundary instead of a UI convenience.
-- ============================================================
REVOKE UPDATE ON accounts FROM authenticated;
GRANT UPDATE (name, default_currency) ON accounts TO authenticated;

-- ============================================================
-- 6. brand-assets storage — admin+ -> owner
-- ============================================================
-- Both names are dropped, not just the old one: this section RENAMES the
-- policies (Admins -> Owners), so on a re-run the old name is already
-- gone and CREATE would fail on the new name still being there. Dropping
-- only the pre-rename name is what made this file non-idempotent, which
-- the deploy bundles explicitly promise it is not.
DROP POLICY IF EXISTS "Admins can upload brand assets" ON storage.objects;
DROP POLICY IF EXISTS "Owners can upload brand assets" ON storage.objects;
CREATE POLICY "Owners can upload brand assets"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role = 'owner'
    )
  );

DROP POLICY IF EXISTS "Admins can update brand assets" ON storage.objects;
DROP POLICY IF EXISTS "Owners can update brand assets" ON storage.objects;
CREATE POLICY "Owners can update brand assets"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role = 'owner'
    )
  );

DROP POLICY IF EXISTS "Admins can delete brand assets" ON storage.objects;
DROP POLICY IF EXISTS "Owners can delete brand assets" ON storage.objects;
CREATE POLICY "Owners can delete brand assets"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role = 'owner'
    )
  );

-- ============================================================
-- 7. Member-management RPCs (018_account_member_rpcs.sql) —
-- admin+ -> owner. CREATE OR REPLACE keeps the same signature and
-- error contract; only the role check changes.
-- ============================================================
CREATE OR REPLACE FUNCTION public.set_member_role(
  p_user_id UUID,
  p_new_role account_role_enum
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'This action requires the account owner'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to demote an owner'
      USING ERRCODE = '22023';
  END IF;
  IF p_new_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to promote to owner'
      USING ERRCODE = '22023';
  END IF;

  UPDATE profiles
  SET account_role = p_new_role
  WHERE user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_account_member(
  p_user_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'This action requires the account owner'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Cannot remove the account owner; transfer ownership first'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  048_brand_display.sql
-- ############################################################

-- ============================================================
-- 048_brand_display.sql
--
-- Brand display mode and logo size options for white-label branding.
-- Allows accounts to configure whether to display logo, text, or both,
-- and select logo display size (sm, md, lg).
-- Also increases brand-assets storage bucket limit to 5 MB for larger logos.
--
-- Idempotent - safe to re-run.
-- ============================================================

-- ============================================================
-- 1. Add brand_display_mode and brand_logo_size columns
-- ============================================================
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS brand_display_mode TEXT DEFAULT 'both';

ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_brand_display_mode_check;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_brand_display_mode_check
  CHECK (brand_display_mode IN ('logo', 'text', 'both'));

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS brand_logo_size TEXT DEFAULT 'sm';

ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_brand_logo_size_check;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_brand_logo_size_check
  CHECK (brand_logo_size IN ('sm', 'md', 'lg'));

-- ============================================================
-- 2. Update brand-assets storage bucket file size limit (5 MB)
-- ============================================================
UPDATE storage.buckets
SET file_size_limit = 5242880
WHERE id = 'brand-assets';

-- ============================================================
-- 3. Reload schema cache for PostgREST
-- ============================================================
NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  049_contact_tasks.sql
-- ############################################################

-- ============================================================
-- 049_contact_tasks.sql
--
-- Scheduled tasks bound to contacts with in-CRM notification on app load.
--
-- Idempotent - safe to re-run.
-- ============================================================

-- ============================================================
-- 1. Create contact_tasks table
-- ============================================================
CREATE TABLE IF NOT EXISTS contact_tasks (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  notes TEXT,
  due_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contact_tasks_contact
  ON contact_tasks(contact_id);

CREATE INDEX IF NOT EXISTS idx_contact_tasks_account_due
  ON contact_tasks(account_id, due_at)
  WHERE completed_at IS NULL AND notified_at IS NULL;

ALTER TABLE contact_tasks ENABLE ROW LEVEL SECURITY;

-- SELECT for any account member (team members can see task context)
DROP POLICY IF EXISTS contact_tasks_select ON contact_tasks;
CREATE POLICY contact_tasks_select ON contact_tasks FOR SELECT
  USING (is_account_member(account_id));

-- INSERT for agent or higher
DROP POLICY IF EXISTS contact_tasks_insert ON contact_tasks;
CREATE POLICY contact_tasks_insert ON contact_tasks FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent') AND auth.uid() = created_by);

-- UPDATE for creator or admin+
DROP POLICY IF EXISTS contact_tasks_update ON contact_tasks;
CREATE POLICY contact_tasks_update ON contact_tasks FOR UPDATE
  USING (
    is_account_member(account_id) AND
    (created_by = auth.uid() OR is_account_member(account_id, 'admin'))
  );

-- DELETE for creator or admin+
DROP POLICY IF EXISTS contact_tasks_delete ON contact_tasks;
CREATE POLICY contact_tasks_delete ON contact_tasks FOR DELETE
  USING (
    is_account_member(account_id) AND
    (created_by = auth.uid() OR is_account_member(account_id, 'admin'))
  );

-- ============================================================
-- 2. Widen notifications_type_check to include ’task_due’
-- ============================================================
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned', 'task_due'));

-- ============================================================
-- 3. Atomic RPC to process due tasks and create notifications
-- ============================================================
CREATE OR REPLACE FUNCTION process_due_tasks()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_account_id UUID;
  v_count INTEGER := 0;
  v_task RECORD;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT account_id INTO v_account_id
  FROM public.profiles
  WHERE user_id = v_user_id
  LIMIT 1;

  IF v_account_id IS NULL THEN
    RETURN 0;
  END IF;

  FOR v_task IN
    SELECT t.id, t.account_id, t.contact_id, t.conversation_id, t.created_by, t.title, t.notes
    FROM public.contact_tasks t
    WHERE t.account_id = v_account_id
      AND t.created_by = v_user_id
      AND t.due_at <= NOW()
      AND t.completed_at IS NULL
      AND t.notified_at IS NULL
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.contact_tasks
    SET notified_at = NOW(),
        updated_at = NOW()
    WHERE id = v_task.id;

    INSERT INTO public.notifications (
      account_id,
      user_id,
      type,
      conversation_id,
      contact_id,
      actor_user_id,
      title,
      body
    ) VALUES (
      v_task.account_id,
      v_task.created_by,
      'task_due',
      v_task.conversation_id,
      v_task.contact_id,
      NULL,
      v_task.title,
      v_task.notes
    );

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.process_due_tasks() TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  050_calls.sql
-- ############################################################

-- ============================================================
-- 050_calls.sql
--
-- Schema for WhatsApp incoming calls support.
-- Idempotent - safe to re-run.
-- ============================================================

-- ============================================================
-- 1. Widen messages content_type check & add call metadata columns
-- ============================================================

ALTER TABLE messages
  DROP CONSTRAINT IF EXISTS messages_content_type_check;

ALTER TABLE messages
  ADD CONSTRAINT messages_content_type_check
  CHECK (content_type IN (
    'text', 'image', 'document', 'audio', 'video',
    'location', 'template', 'interactive', 'call'
  ));

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS call_outcome TEXT CHECK (call_outcome IS NULL OR call_outcome IN ('accepted', 'missed', 'rejected', 'failed')),
  ADD COLUMN IF NOT EXISTS call_duration_seconds INTEGER;

-- Unique partial index for idempotency on terminal call messages
CREATE UNIQUE INDEX IF NOT EXISTS messages_call_wacid_key
  ON messages(message_id) WHERE content_type = 'call';

-- ============================================================
-- 2. Create call_sessions table (ephemeral live state)
-- ============================================================

CREATE TABLE IF NOT EXISTS call_sessions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES contacts(id) ON DELETE CASCADE,
  wa_call_id TEXT NOT NULL UNIQUE,
  direction TEXT NOT NULL DEFAULT 'USER_INITIATED' CHECK (direction = 'USER_INITIATED'),
  offer_sdp TEXT NOT NULL,
  answer_sdp TEXT,
  ring_user_ids UUID[] NOT NULL DEFAULT '{}',
  answered_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'ringing' CHECK (status IN ('ringing', 'claimed', 'connected', 'ended', 'rejected', 'failed')),
  end_reason TEXT CHECK (end_reason IS NULL OR end_reason IN ('user_busy', 'timeout', 'rejected', 'hung_up', 'failed', 'cancelled', 'completed', 'rejected_by_agent', 'hung_up_by_agent', 'pre_accept_failed', 'accept_failed', 'accepted', 'missed')),
  duration_seconds INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  answered_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '45 seconds')
);

CREATE INDEX IF NOT EXISTS idx_call_sessions_account_status
  ON call_sessions(account_id, status);

CREATE INDEX IF NOT EXISTS idx_call_sessions_wa_call_id
  ON call_sessions(wa_call_id);

-- Enable RLS
ALTER TABLE call_sessions ENABLE ROW LEVEL SECURITY;

-- Only SELECT policy for authenticated users (writes strictly via service-role)
DROP POLICY IF EXISTS call_sessions_select ON call_sessions;
CREATE POLICY call_sessions_select ON call_sessions FOR SELECT TO authenticated
  USING (
    is_account_member(account_id) AND
    (auth.uid() = ANY(ring_user_ids) OR answered_by = auth.uid())
  );

-- Add to Realtime publication
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'call_sessions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE call_sessions;
  END IF;
END $$;

-- Atomic update for conversation last message & unread count
CREATE OR REPLACE FUNCTION public.update_conversation_last_message(
  p_conversation_id UUID,
  p_last_message_text TEXT,
  p_last_message_at TIMESTAMPTZ DEFAULT NOW(),
  p_increment_unread BOOLEAN DEFAULT TRUE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.conversations WHERE id = p_conversation_id) THEN
    RETURN;
  END IF;

  UPDATE public.conversations
  SET
    last_message_text = p_last_message_text,
    last_message_at = p_last_message_at,
    unread_count = CASE WHEN p_increment_unread THEN COALESCE(unread_count, 0) + 1 ELSE unread_count END,
    updated_at = NOW()
  WHERE id = p_conversation_id;
END;
$$;

-- Restrict RPC execution strictly to service-role (webhook internal helper)
REVOKE EXECUTE ON FUNCTION public.update_conversation_last_message(UUID, TEXT, TIMESTAMPTZ, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_conversation_last_message(UUID, TEXT, TIMESTAMPTZ, BOOLEAN) TO service_role;

-- ############################################################
-- ##  051_account_appearance.sql
-- ############################################################

-- ============================================================
-- 051_account_appearance.sql
--
-- Account-wide appearance (accent theme + light/dark mode). Previously
-- each user’s choice lived in their own browser’s localStorage only
-- (see src/hooks/use-theme.tsx) — this adds a shared default on the
-- account row so the owner’s pick becomes what every member sees.
--
-- Write access
--   These columns are deliberately left OUT of the `GRANT UPDATE
--   (name, default_currency) ON accounts TO authenticated` from
--   migration 047 — no GRANT statement here means `authenticated`
--   cannot write them at all, session or not. The only path is
--   PUT /api/account/appearance, which is owner-gated
--   (requireRole(’owner’)) and writes through the service-role client,
--   the same shape as /api/account/brand for brand_name / logo_url.
--
-- Read access is unaffected: accounts_update is the only revoked verb,
-- so accounts_select (`is_account_member(id)`) already lets every
-- member read these two columns, which is what lets everyone’s
-- session pick up the owner’s choice.
--
-- Idempotent — safe to re-run.
-- ============================================================

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'violet';

ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_theme_check;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_theme_check
  CHECK (theme IN ('violet', 'emerald', 'cobalt', 'amber', 'rose'));

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'dark';

ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_mode_check;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_mode_check
  CHECK (mode IN ('light', 'dark'));

NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  052_revoke_public_execute.sql
-- ############################################################

-- ============================================================
-- 052_revoke_public_execute
--
-- Cierra P0-SEC-05: ninguna función SECURITY DEFINER queda con
-- EXECUTE para PUBLIC.
--
-- EL PROBLEMA
--
-- Postgres concede EXECUTE a PUBLIC en toda función nueva, sin que
-- nadie lo escriba. Una función SECURITY DEFINER, por definición,
-- corre con los privilegios de su dueño y **se salta RLS** — es su
-- razón de ser. Las dos cosas juntas significan que cada función de
-- este esquema que nadie revocó a mano es una escritura sin RLS
-- accesible con la clave `anon`, la misma que viaja en el bundle del
-- navegador y es pública por diseño.
--
-- No es teórico. Medido contra el stack local, antes de esta
-- migración, con solo la clave anon y sin sesión alguna:
--
--   POST /rest/v1/rpc/record_webhook_failure
--     {"endpoint_id":"<uuid>","max_failures":1}
--   → HTTP 204, y el endpoint pasa de is_active=true a false.
--
-- Es decir: cualquiera desactiva el webhook de cualquier inquilino
-- con una petición. `claim_ai_reply_slot` es del mismo tipo — agota
-- el presupuesto de auto-respuesta de una conversación ajena — y su
-- identificador es justo el que ahora viaja en la URL del inbox
-- (/inbox/<conversationId>, P0-BUG-04), así que basta un enlace
-- compartido o una captura.
--
-- CORRECCIÓN AL PLAN
--
-- La tarea decía «revocar EXECUTE a PUBLIC» y nombraba cinco
-- funciones. Ambas cosas se quedan cortas, comprobado contra
-- pg_proc:
--
--   1. Son ONCE las funciones SECURITY DEFINER con EXECUTE para
--      PUBLIC, no cinco.
--   2. Revocar solo a PUBLIC no basta. `pg_default_acl` muestra que
--      en el esquema public hay ALTER DEFAULT PRIVILEGES que conceden
--      EXECUTE directamente a `anon` y `authenticated`. Una concesión
--      directa sobrevive a REVOKE ... FROM PUBLIC. Por eso aquí se
--      revoca a los tres y se vuelve a conceder solo lo necesario.
--
-- CRITERIO
--
-- Cada función recupera exactamente el rol que la llama de verdad,
-- verificado contra el código, no supuesto:
--
--   service_role  → la llama el servidor (cliente service-role).
--   authenticated → la llama el navegador con sesión.
--   (ninguno)     → solo la invoca un trigger o otra función
--                   SECURITY DEFINER, y ahí el usuario efectivo es el
--                   dueño (postgres), que no necesita concesión.
--
-- Nota sobre triggers: Postgres comprueba EXECUTE al CREAR el
-- trigger, no al dispararlo, y PostgREST no expone funciones que
-- devuelven `trigger`. Revocarlas no las rompe; se verifica
-- ejercitándolas, no razonando sobre ellas.
--
-- Idempotente — seguro de reejecutar.
-- ============================================================

-- ============================================================
-- 1. SERVIDOR (service_role)
-- ============================================================

-- src/lib/ai/auto-reply.ts:165 — cliente service-role.
REVOKE ALL ON FUNCTION public.claim_ai_reply_slot(uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_reply_slot(uuid, integer)
  TO service_role;

-- src/lib/webhooks/deliver.ts:151 — cliente service-role.
REVOKE ALL ON FUNCTION public.record_webhook_failure(uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_webhook_failure(uuid, integer)
  TO service_role;

-- ============================================================
-- 2. NAVEGADOR CON SESIÓN (authenticated)
-- ============================================================

-- src/components/presence/presence-heartbeat.tsx:59 — el latido de
-- presencia sale del navegador. La función ya se defiende sola
-- (RAISE 42501 si auth.uid() es NULL), y eso no cambia: es defensa en
-- profundidad, no un sustituto de la concesión.
REVOKE ALL ON FUNCTION public.touch_presence(text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.touch_presence(text)
  TO authenticated;

-- src/hooks/use-unread-notifications.ts:25 — el navegador dispara el
-- barrido de tareas vencidas. Acota por la cuenta del propio llamante.
REVOKE ALL ON FUNCTION public.process_due_tasks()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_due_tasks()
  TO authenticated;

-- ============================================================
-- 3. PREDICADO DE RLS
-- ============================================================

-- `is_account_member` es distinto y merece explicación, porque aquí
-- `anon` SÍ conserva EXECUTE.
--
-- 120 políticas RLS de este esquema lo invocan con rol `{public}`, es
-- decir aplicables a cualquier rol, `anon` incluido. Cuando una
-- política llama a una función, Postgres comprueba EXECUTE contra el
-- rol que consulta. Sin concesión, una consulta anónima contra
-- cualquiera de esas 120 tablas dejaría de devolver cero filas y
-- pasaría a fallar con «permission denied for function».
--
-- Y no se gana nada a cambio: la función es un predicado puro que
-- pregunta si auth.uid() pertenece a la cuenta. Sin sesión, auth.uid()
-- es NULL, ninguna fila de profiles casa y devuelve false siempre. No
-- filtra si la cuenta existe, ni quién la compone — no sirve de
-- oráculo. Se revoca PUBLIC (que es lo que pide la tarea) y se
-- conceden los roles reales de forma explícita.
REVOKE ALL ON FUNCTION public.is_account_member(uuid, account_role_enum)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_account_member(uuid, account_role_enum)
  TO anon, authenticated, service_role;

-- ============================================================
-- 4. SOLO PARA TRIGGERS O USO INTERNO
--
-- Nadie las llama por RPC. `_bcast_bump` y
-- `recompute_broadcast_counts` se invocan desde dentro de
-- `broadcast_recipient_aggregate_trigger`, que es SECURITY DEFINER:
-- allí el usuario efectivo es postgres y la concesión sobra.
-- ============================================================

REVOKE ALL ON FUNCTION public._bcast_bump(uuid, text, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.recompute_broadcast_counts(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.broadcast_recipient_aggregate_trigger()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_conversation_assigned()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_deal_assigned()
  FROM PUBLIC, anon, authenticated;

-- ============================================================
-- 5. LAS QUE YA ESTABAN BIEN — se reafirma la revocación a anon
--
-- Estas ya tenían REVOKE ... FROM PUBLIC en su migración original, así
-- que la tarea las daba por cerradas. En producción lo están. Se
-- repiten aquí por dos razones: el seed de desarrollo las volvía a
-- abrir con un GRANT ALL ON ALL FUNCTIONS (corregido en el mismo
-- commit), y una concesión directa a `anon` desde ALTER DEFAULT
-- PRIVILEGES sobreviviría igualmente al REVOKE de PUBLIC. Reafirmarlo
-- es idempotente y deja el invariante comprobable de un vistazo.
-- ============================================================

REVOKE ALL ON FUNCTION public.merge_contact_group(uuid[])
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.merge_duplicate_contacts()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.merge_duplicate_conversations()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.increment_automation_execution_count(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_automation_execution_count(uuid)
  TO service_role;
REVOKE ALL ON FUNCTION public.increment_flow_execution_count(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_flow_execution_count(uuid)
  TO service_role;
REVOKE ALL ON FUNCTION public.increment_tracked_link_clicks(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_tracked_link_clicks(uuid)
  TO service_role;
REVOKE ALL ON FUNCTION public.update_conversation_last_message(uuid, text, timestamptz, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_conversation_last_message(uuid, text, timestamptz, boolean)
  TO service_role;

-- Invitaciones: `peek_invitation` es la única que `anon` debe poder
-- llamar — ocurre antes de que exista sesión (/join/[token]).
REVOKE ALL ON FUNCTION public.peek_invitation(text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peek_invitation(text)
  TO anon, authenticated;

REVOKE ALL ON FUNCTION public.redeem_invitation(text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(text)
  TO authenticated;

-- Gestión de miembros: siempre con sesión.
REVOKE ALL ON FUNCTION public.remove_account_member(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_account_member(uuid)
  TO authenticated;

REVOKE ALL ON FUNCTION public.set_member_role(uuid, account_role_enum)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_member_role(uuid, account_role_enum)
  TO authenticated;

REVOKE ALL ON FUNCTION public.transfer_account_ownership(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_account_ownership(uuid)
  TO authenticated;

-- ############################################################
-- ##  053_schema_release.sql
-- ############################################################

-- ============================================================
-- 053_schema_release
--
-- Un registro de qué se ha aplicado en cada proyecto (P0-SEC-07).
--
-- EL PROBLEMA
--
-- En este montaje no hay migration runner: los bundles de
-- docs/deploy/ se pegan a mano en el editor SQL de Supabase, y hasta
-- ahora NADA anotaba que se hubieran corrido. La única forma de
-- responder a «¿qué le falta a este cliente?» era mirar el esquema y
-- deducirlo — y deducir tiene un punto ciego: solo ve lo que dejó
-- rastro.
--
-- Ese punto ciego ya costó dos hallazgos reales en esta misma tanda
-- (P0-SEC-06): la migración 034 no tenía bundle propio, así que un
-- proyecto migrado release a release podía no tenerla; y
-- `check-applied.sql` ni siquiera la miraba. Ninguna de las dos cosas
-- era visible sin ir a leer el catálogo a mano.
--
-- QUÉ REGISTRA, Y POR QUÉ ASÍ
--
-- Una fila por MIGRACIÓN, no por bundle. Los bundles se solapan a
-- propósito —`full-install.sql` contiene las 53, `inbox-dedup.sql`
-- contiene de la 022 a la 036— así que registrar por bundle haría
-- imposible responder «¿tiene la 034?» sin saberse de memoria qué
-- contiene cada archivo. Registrando por migración, los dos caminos
-- convergen en el mismo hecho.
--
-- `applied_at` es el de la PRIMERA aplicación: el INSERT lleva
-- ON CONFLICT DO NOTHING, así que reejecutar un bundle no duplica
-- filas ni reescribe la fecha. Cuándo se aplicó por primera vez es el
-- dato con valor forense; cuándo se repitió, no.
--
-- ESTO NO SUSTITUYE A MIRAR EL ESQUEMA
--
-- Es un registro de lo que alguien DIJO que corrió; el catálogo es la
-- verdad de lo que hay. Pueden discrepar —un editor que corta el
-- script a la mitad deja la mitad de los objetos y la fila igual— y
-- `check-applied.sql` enseña las dos columnas juntas justo para que la
-- discrepancia salte a la vista en vez de esconderse.
--
-- Idempotente — seguro de reejecutar.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.schema_release (
  -- El número de la migración, tal como se llama en
  -- supabase/migrations/ (’034’, ’052’). TEXT y no INT para conservar
  -- los ceros a la izquierda: ’034’ ordena y se lee igual que el
  -- nombre del archivo, y ’34’ no.
  version TEXT PRIMARY KEY,
  -- Qué archivo la trajo. Con los bundles solapados, saber si una
  -- migración entró por `full-install.sql` o por su release suelta
  -- explica muchas discrepancias.
  bundle TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Quién la corrió. En el editor de Supabase será `postgres`; en un
  -- `db reset` local, también. Sirve para distinguir una aplicación
  -- manual de una automatizada el día que exista un runner.
  applied_by TEXT NOT NULL DEFAULT current_user
);

COMMENT ON TABLE public.schema_release IS
  'Registro de migraciones aplicadas. Una fila por migracion, no por bundle. Ver docs/deploy/README.md.';

-- No son datos de inquilino: es metadato del despliegue. Nadie que
-- llegue por PostgREST tiene por qué leerlo — enumerar qué parches
-- lleva un proyecto es justo lo que ayuda a quien busca uno que falte.
--
-- RLS activada sin ninguna politica: `anon` y `authenticated` obtienen
-- cero filas, `service_role` y `postgres` la ven entera. Los REVOKE
-- son explicitos por la misma razon que en la 052 — los privilegios
-- por defecto del esquema conceden a anon y authenticated al crear.
ALTER TABLE public.schema_release ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.schema_release FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.schema_release TO service_role;

-- ============================================================
-- Relleno retroactivo
--
-- Un proyecto que ya está al día no debe aparecer como si no tuviera
-- nada: eso convertiría el registro en ruido desde el primer día y
-- nadie volvería a mirarlo.
--
-- Se registra cada migración cuya huella se pueda comprobar en el
-- catálogo AHORA MISMO. No se da por hecho: si el objeto no está, la
-- fila no se escribe, y `check-applied.sql` lo señalará. Se marcan
-- como venidas de `full-install.sql` porque es lo único que se puede
-- afirmar con honestidad — no sabemos qué archivo las trajo.
-- ============================================================

INSERT INTO public.schema_release (version, bundle, applied_by)
SELECT v.version, 'docs/deploy/full-install.sql', 'backfill-053'
FROM (VALUES
  ('022', to_regclass('public.idx_contacts_account_phone_normalized') IS NOT NULL),
  ('036', to_regclass('public.idx_conversations_account_contact') IS NOT NULL),
  ('037', to_regclass('public.ad_campaigns') IS NOT NULL),
  ('040', to_regclass('public.tracked_links') IS NOT NULL),
  ('043', EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'accounts' AND column_name = 'brand_name')),
  ('044', EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'whatsapp_config' AND column_name = 'meta_app_id')),
  ('048', EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'accounts' AND column_name = 'brand_display_mode')),
  ('049', to_regclass('public.contact_tasks') IS NOT NULL),
  ('050', to_regclass('public.call_sessions') IS NOT NULL),
  ('051', EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'accounts' AND column_name = 'theme')),
  ('034', EXISTS (SELECT 1 FROM pg_trigger t
                  JOIN pg_class c ON c.oid = t.tgrelid
                  JOIN pg_namespace n ON n.oid = c.relnamespace
                  WHERE NOT t.tgisinternal AND n.nspname = 'public'
                    AND c.relname = 'profiles'
                    AND t.tgname = 'enforce_profile_privilege_columns')),
  ('052', NOT EXISTS (SELECT 1 FROM pg_proc p
                      JOIN pg_namespace n ON n.oid = p.pronamespace
                      WHERE n.nspname = 'public' AND p.prosecdef
                        AND has_function_privilege('public', p.oid, 'EXECUTE')))
) AS v(version, present)
WHERE v.present
ON CONFLICT (version) DO NOTHING;

-- Y la propia 053, que por definición acaba de aplicarse.
INSERT INTO public.schema_release (version, bundle)
VALUES ('053', 'docs/deploy/schema-release.sql')
ON CONFLICT (version) DO NOTHING;

-- ############################################################
-- ##  054_inbox_read_state.sql
-- ############################################################

-- Shared inbox receipts. Message identity, rather than provider timestamps,
-- bounds acknowledgements; a concurrent/new/backdated message stays unread.
BEGIN;
SET LOCAL lock_timeout = '10s';
-- Acquire both table locks without waiting: a partial lock acquisition must
-- not deadlock an ingress/receipt already holding the other table. Abort this
-- migration harmlessly if busy; retry in the agreed maintenance window.
LOCK TABLE public.conversations, public.messages IN ACCESS EXCLUSIVE MODE NOWAIT;

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS inbox_unread boolean NOT NULL DEFAULT false;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS unread_revision bigint NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_messages_inbox_pending ON public.messages(conversation_id, id) WHERE inbox_unread;
CREATE INDEX IF NOT EXISTS idx_messages_inbound_delivery ON public.messages(conversation_id, message_id) WHERE sender_type = 'customer' AND message_id IS NOT NULL;

-- Preserve the old aggregate once. The precise historical read identities are
-- unknowable; choose the latest N eligible rows without claiming read times.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.schema_release WHERE version = '054') THEN
    IF EXISTS (
      SELECT 1 FROM public.conversations c WHERE coalesce(c.unread_count, 0) < 0
        OR coalesce(c.unread_count, 0) > (
          SELECT count(*) FROM public.messages m WHERE m.conversation_id = c.id
            AND m.sender_type = 'customer'
            AND (m.content_type <> 'call' OR m.call_outcome = 'missed')
        )
    ) THEN
      RAISE EXCEPTION '054: unread counters cannot be reconciled with eligible history; investigate before migrating';
    END IF;
    WITH ranked AS (
      SELECT m.id, c.unread_count,
        row_number() OVER (PARTITION BY m.conversation_id ORDER BY m.created_at DESC, m.id DESC) AS n
      FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
      WHERE m.sender_type = 'customer' AND (m.content_type <> 'call' OR m.call_outcome = 'missed')
    )
    UPDATE public.messages m SET inbox_unread = true FROM ranked r
      WHERE m.id = r.id AND r.n <= coalesce(r.unread_count, 0);
    UPDATE public.conversations SET unread_count = coalesce(unread_count, 0);
  END IF;
END $$;
ALTER TABLE public.conversations ALTER COLUMN unread_count SET NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.conversations'::regclass AND conname='conversations_unread_nonnegative') THEN
    ALTER TABLE public.conversations ADD CONSTRAINT conversations_unread_nonnegative CHECK (unread_count >= 0);
  END IF;
END $$;

-- Invoker guards distinguish direct API writes from the narrowly granted
-- SECURITY DEFINER receipt/aggregate functions. No caller-controlled GUC bypass.
CREATE OR REPLACE FUNCTION public.guard_inbox_aggregate() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated', 'service_role') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.unread_count := 0;
      NEW.unread_revision := 0;
    ELSE
      -- Legacy clients/webhooks may still send zero or a stale N+1. Ignore
      -- just these fields so unrelated preview/status updates keep working.
      NEW.unread_count := OLD.unread_count;
      NEW.unread_revision := OLD.unread_revision;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_inbox_aggregate ON public.conversations;
CREATE TRIGGER guard_inbox_aggregate BEFORE INSERT OR UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.guard_inbox_aggregate();

CREATE OR REPLACE FUNCTION public.guard_inbox_message_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated', 'service_role') AND
    (NEW.inbox_unread IS DISTINCT FROM OLD.inbox_unread OR
     NEW.conversation_id IS DISTINCT FROM OLD.conversation_id OR
     NEW.sender_type IS DISTINCT FROM OLD.sender_type OR
     NEW.content_type IS DISTINCT FROM OLD.content_type OR
     NEW.call_outcome IS DISTINCT FROM OLD.call_outcome) THEN
    RAISE EXCEPTION 'Use the inbox receipt operation for protected message state' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_inbox_message_update ON public.messages;
CREATE TRIGGER guard_inbox_message_update BEFORE UPDATE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.guard_inbox_message_update();

CREATE OR REPLACE FUNCTION public.prepare_inbox_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- All ingress and receipt operations take this same lock first. NO KEY
  -- UPDATE also avoids conflicting with the message FK’s key-share lock.
  PERFORM 1 FROM public.conversations WHERE id = NEW.conversation_id FOR NO KEY UPDATE;
  IF NEW.sender_type = 'customer' AND NEW.message_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.messages m WHERE m.conversation_id = NEW.conversation_id
      AND m.sender_type = 'customer' AND m.message_id = NEW.message_id AND m.id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'Inbound delivery already persisted' USING ERRCODE = '23505';
  END IF;
  NEW.inbox_unread := NEW.sender_type = 'customer'
    AND (NEW.content_type <> 'call' OR coalesce(NEW.call_outcome = 'missed', false));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS prepare_inbox_message ON public.messages;
CREATE TRIGGER prepare_inbox_message BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.prepare_inbox_message();

-- Statement transition tables make a batch receipt one aggregate write, not
-- one UPDATE per message. Status/reaction edits and idempotent receipts write none.
CREATE OR REPLACE FUNCTION public.apply_inbox_message_delta() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    FOR r IN SELECT conversation_id, count(*) AS delta FROM new_rows WHERE inbox_unread GROUP BY conversation_id ORDER BY conversation_id LOOP
      UPDATE public.conversations SET unread_count = unread_count + r.delta,
        unread_revision = unread_revision + 1 WHERE id = r.conversation_id;
    END LOOP;
  ELSIF TG_OP = 'DELETE' THEN
    FOR r IN SELECT conversation_id, -count(*) AS delta FROM old_rows WHERE inbox_unread GROUP BY conversation_id ORDER BY conversation_id LOOP
      UPDATE public.conversations SET unread_count = unread_count + r.delta,
        unread_revision = unread_revision + 1 WHERE id = r.conversation_id;
    END LOOP;
  ELSE
    FOR r IN SELECT conversation_id, sum(delta) AS delta FROM (
      SELECT conversation_id, 1 AS delta FROM new_rows WHERE inbox_unread
      UNION ALL SELECT conversation_id, -1 AS delta FROM old_rows WHERE inbox_unread
    ) d GROUP BY conversation_id HAVING sum(delta) <> 0 ORDER BY conversation_id LOOP
      UPDATE public.conversations SET unread_count = unread_count + r.delta,
        unread_revision = unread_revision + 1 WHERE id = r.conversation_id;
    END LOOP;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS inbox_message_insert ON public.messages;
DROP TRIGGER IF EXISTS inbox_message_update ON public.messages;
DROP TRIGGER IF EXISTS inbox_message_delete ON public.messages;
CREATE TRIGGER inbox_message_insert AFTER INSERT ON public.messages REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.apply_inbox_message_delta();
CREATE TRIGGER inbox_message_update AFTER UPDATE ON public.messages REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.apply_inbox_message_delta();
CREATE TRIGGER inbox_message_delete AFTER DELETE ON public.messages REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.apply_inbox_message_delta();

CREATE OR REPLACE FUNCTION public.acknowledge_inbox_messages(p_conversation_id uuid, p_message_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.conversations;
BEGIN
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation_id FOR NO KEY UPDATE;
  IF NOT FOUND OR NOT public.is_account_member(c.account_id, 'agent') THEN
    RAISE EXCEPTION 'Conversation not available for acknowledgement' USING ERRCODE = '42501';
  END IF;
  IF p_message_ids IS NULL OR cardinality(p_message_ids) > 500 OR array_position(p_message_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Expected at most 500 message IDs' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.messages WHERE id = ANY(p_message_ids) AND conversation_id <> p_conversation_id) THEN
    RAISE EXCEPTION 'Message does not belong to conversation' USING ERRCODE = '22023';
  END IF;
  UPDATE public.messages SET inbox_unread = false
    WHERE conversation_id = p_conversation_id AND id = ANY(p_message_ids) AND inbox_unread;
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation_id;
  -- Missing/deleted IDs are terminal too. Retrying an already committed batch
  -- returns the same acknowledgement without touching any row.
  RETURN jsonb_build_object('acknowledged_ids', p_message_ids,
    'conversation_id', c.id, 'unread_count', c.unread_count, 'unread_revision', c.unread_revision);
END $$;
REVOKE ALL ON FUNCTION public.acknowledge_inbox_messages(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acknowledge_inbox_messages(uuid, uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION public.prepare_inbox_message() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_inbox_message_delta() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_inbox_message_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_inbox_aggregate() FROM PUBLIC, anon, authenticated;

-- Preserve the old signature for old application instances. Message INSERT
-- now owns the count, including missed-call eligibility.
CREATE OR REPLACE FUNCTION public.update_conversation_last_message(
  p_conversation_id uuid, p_last_message_text text,
  p_last_message_at timestamptz DEFAULT now(), p_increment_unread boolean DEFAULT true
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.conversations SET last_message_text = p_last_message_text,
    last_message_at = p_last_message_at, updated_at = now() WHERE id = p_conversation_id;
END $$;
REVOKE ALL ON FUNCTION public.update_conversation_last_message(uuid, text, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_conversation_last_message(uuid, text, timestamptz, boolean) TO service_role;


-- Merges lock all parents before moving message rows. Counts now travel with
-- receipts; recompute from those receipts instead of a pre-lock SUM.
CREATE OR REPLACE FUNCTION public.merge_duplicate_conversations()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_group    RECORD;
  v_survivor UUID;
  v_losers   UUID[];
  v_all      UUID[];
  v_merged   INTEGER := 0;
BEGIN
  FOR v_group IN
    SELECT account_id,
           contact_id,
           array_agg(id ORDER BY created_at ASC, id ASC) AS ids,
           COALESCE(SUM(unread_count), 0)                AS total_unread
    FROM conversations
    GROUP BY account_id, contact_id
    HAVING count(*) > 1
  LOOP
    PERFORM 1 FROM public.conversations WHERE id = ANY(v_group.ids) ORDER BY id FOR NO KEY UPDATE;
    v_all      := v_group.ids;
    v_survivor := v_all[1];
    v_losers   := v_all[2:array_length(v_all, 1)];

    -- Re-point every conversation-scoped child from the losers onto
    -- the survivor. None of these carry a conversation-scoped unique
    -- constraint (message_id is intentionally non-unique — see
    -- migration 009), so a plain UPDATE is safe. Doing this BEFORE the
    -- delete is what saves the ON DELETE CASCADE children (messages,
    -- message_reactions, notifications) from being removed with the
    -- loser conversations.
    UPDATE messages          SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE message_reactions SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE deals             SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE flow_runs         SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE notifications     SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE ai_usage_log      SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);

    -- Roll the merged unread counts onto the survivor and re-derive
    -- its last-message summary from the now-complete message set, so
    -- the surviving thread reflects the full history.
    UPDATE conversations c
    SET unread_count      = (SELECT count(*) FROM public.messages WHERE conversation_id = v_survivor AND inbox_unread),
        last_message_text = lm.content_text,
        last_message_at   = lm.created_at,
        updated_at        = NOW()
    FROM (
      SELECT content_text, created_at
      FROM messages
      WHERE conversation_id = v_survivor
      ORDER BY created_at DESC
      LIMIT 1
    ) lm
    WHERE c.id = v_survivor;

    -- Survivor may have no messages at all (edge case). Still fold in
    -- the merged unread count in that case.
    UPDATE conversations
    SET unread_count = (SELECT count(*) FROM public.messages WHERE conversation_id = v_survivor AND inbox_unread),
        updated_at   = NOW()
    WHERE id = v_survivor
      AND NOT EXISTS (SELECT 1 FROM messages WHERE conversation_id = v_survivor);

    DELETE FROM conversations WHERE id = ANY(v_losers);

    v_merged := v_merged + COALESCE(array_length(v_losers, 1), 0);
  END LOOP;

  RETURN v_merged;
END;
$$;
REVOKE ALL ON FUNCTION public.merge_duplicate_conversations() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.merge_contact_group(p_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_all           UUID[];
  v_survivor      UUID;
  v_losers        UUID[];
  v_accounts      INTEGER;
  v_conv_survivor UUID;
  v_conv_unread   INTEGER;
BEGIN
  -- Oldest first: the survivor is the row every other write path already
  -- converges on (see findOrCreateConversation’s `order by created_at`).
  SELECT array_agg(id ORDER BY created_at ASC, id ASC)
    INTO v_all
    FROM contacts
   WHERE id = ANY(p_ids);

  IF v_all IS NULL OR array_length(v_all, 1) < 2 THEN
    RETURN 0;
  END IF;

  -- Refuse to merge across tenants. Nothing should ever call this with a
  -- mixed set, and silently collapsing two accounts’ contacts would be
  -- an unrecoverable tenancy breach — fail loudly instead.
  SELECT count(DISTINCT account_id) INTO v_accounts
    FROM contacts WHERE id = ANY(v_all);
  IF v_accounts > 1 THEN
    RAISE EXCEPTION 'merge_contact_group: refusing to merge contacts across % accounts', v_accounts;
  END IF;

  v_survivor := v_all[1];
  v_losers   := v_all[2:array_length(v_all, 1)];

  PERFORM 1 FROM public.conversations WHERE contact_id = ANY(v_all) ORDER BY id FOR NO KEY UPDATE;

  -- ---- conversations ---------------------------------------
  -- This block is the whole point of the migration. Re-pointing the
  -- losers’ conversations directly at the survivor violates
  -- idx_conversations_account_contact as soon as the group holds two,
  -- so collapse them into a single conversation FIRST, then move that
  -- one. Children are re-pointed before the delete so the cascade
  -- never takes a message with it.
  SELECT id INTO v_conv_survivor
    FROM conversations
   WHERE contact_id = ANY(v_all)
   ORDER BY created_at ASC, id ASC
   LIMIT 1;

  IF v_conv_survivor IS NOT NULL THEN
    SELECT COALESCE(SUM(unread_count), 0) INTO v_conv_unread
      FROM conversations WHERE contact_id = ANY(v_all);

    UPDATE messages          SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE message_reactions SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE deals             SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE flow_runs         SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE notifications     SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE ai_usage_log      SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);

    DELETE FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor;

    -- One conversation left in the group: now the re-point is safe.
    UPDATE conversations
       SET contact_id   = v_survivor,
           unread_count = (SELECT count(*) FROM public.messages WHERE conversation_id = v_conv_survivor AND inbox_unread),
           updated_at   = NOW()
     WHERE id = v_conv_survivor;

    -- Re-derive the thread summary from the now-complete message set.
    UPDATE conversations c
       SET last_message_text = lm.content_text,
           last_message_at   = lm.created_at
      FROM (
        SELECT content_text, created_at
          FROM messages
         WHERE conversation_id = v_conv_survivor
         ORDER BY created_at DESC
         LIMIT 1
      ) lm
     WHERE c.id = v_conv_survivor;
  END IF;

  -- ---- every other contact-scoped child --------------------
  -- Unchanged from migration 022; these tables carry no contact-scoped
  -- unique constraint, so a plain re-point is safe.
  UPDATE contact_notes                 SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE deals                         SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE broadcast_recipients          SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE automation_logs               SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE automation_pending_executions SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);

  -- Conflict-guarded for UNIQUE(contact_id, tag_id).
  UPDATE contact_tags ct SET contact_id = v_survivor
    WHERE ct.contact_id = ANY(v_losers)
      AND NOT EXISTS (
        SELECT 1 FROM contact_tags s
        WHERE s.contact_id = v_survivor AND s.tag_id = ct.tag_id
      );
  DELETE FROM contact_tags WHERE contact_id = ANY(v_losers);

  -- Same guard for UNIQUE(contact_id, custom_field_id).
  UPDATE contact_custom_values cv SET contact_id = v_survivor
    WHERE cv.contact_id = ANY(v_losers)
      AND NOT EXISTS (
        SELECT 1 FROM contact_custom_values s
        WHERE s.contact_id = v_survivor AND s.custom_field_id = cv.custom_field_id
      );
  DELETE FROM contact_custom_values WHERE contact_id = ANY(v_losers);

  -- flow_runs has a partial UNIQUE on active runs per contact; move only
  -- non-active ones and let the FK NULL the rest.
  UPDATE flow_runs SET contact_id = v_survivor
    WHERE contact_id = ANY(v_losers) AND status <> 'active';

  DELETE FROM contacts WHERE id = ANY(v_losers);

  RETURN COALESCE(array_length(v_losers, 1), 0);
END;
$$;
REVOKE ALL ON FUNCTION public.merge_contact_group(uuid[]) FROM PUBLIC, anon, authenticated;

INSERT INTO public.schema_release(version, bundle) VALUES ('054', 'docs/deploy/inbox-read-state.sql') ON CONFLICT DO NOTHING;
COMMIT;

-- ############################################################
-- ##  055_ai_attachment_settings.sql
-- ############################################################

-- Account-level controls for the assistant’s context, attachment reading and summaries.

ALTER TABLE public.ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_auto_reply_max_per_conversation_check;

ALTER TABLE public.ai_configs
  ADD CONSTRAINT ai_configs_auto_reply_max_per_conversation_check
    CHECK (auto_reply_max_per_conversation BETWEEN 1 AND 50),
  ADD COLUMN IF NOT EXISTS context_messages integer NOT NULL DEFAULT 20
    CHECK (context_messages BETWEEN 1 AND 200),
  ADD COLUMN IF NOT EXISTS reply_read_images boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS reply_read_pdfs boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS summary_read_images boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS summary_read_pdfs boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS summary_on_close boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS summary_daily_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS summary_daily_time time without time zone NOT NULL DEFAULT '00:00'
    CHECK (summary_daily_time < '24:00' AND EXTRACT(SECOND FROM summary_daily_time) = 0),
  ADD COLUMN IF NOT EXISTS summary_time_zone text NOT NULL DEFAULT 'UTC'
    CHECK (summary_time_zone ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$');

-- ############################################################
-- ##  056_ai_conversation_summaries.sql
-- ############################################################

-- Protected summary notes, meaningful message revisions, and durable work claims.

CREATE TABLE IF NOT EXISTS public.ai_conversation_summaries (
  conversation_id uuid PRIMARY KEY REFERENCES public.conversations(id) ON DELETE CASCADE,
  note_text text NOT NULL CHECK (length(btrim(note_text)) > 0),
  unreadable_attachments text[] NOT NULL DEFAULT '{}',
  source_version bigint NOT NULL,
  source_fingerprint text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ai_conversation_summaries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_conversation_summaries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.ai_conversation_summaries TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ai_conversation_summaries TO service_role;
DROP POLICY IF EXISTS ai_conversation_summaries_select ON public.ai_conversation_summaries;
CREATE POLICY ai_conversation_summaries_select ON public.ai_conversation_summaries
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_id AND public.is_account_member(c.account_id)
    )
  );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
    AND NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
        AND tablename = 'ai_conversation_summaries'
    ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.ai_conversation_summaries;
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.ai_summary_content_versions (
  conversation_id uuid PRIMARY KEY REFERENCES public.conversations(id) ON DELETE CASCADE,
  version bigint NOT NULL DEFAULT 1
);

ALTER TABLE public.ai_summary_content_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_summary_content_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ai_summary_content_versions TO service_role;

CREATE OR REPLACE FUNCTION public.bump_ai_summary_content_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  previous_id uuid;
  current_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND
     (OLD.conversation_id, OLD.sender_type, OLD.content_type, OLD.content_text,
      OLD.media_url, OLD.template_name, OLD.interactive_payload, OLD.created_at)
     IS NOT DISTINCT FROM
     (NEW.conversation_id, NEW.sender_type, NEW.content_type, NEW.content_text,
      NEW.media_url, NEW.template_name, NEW.interactive_payload, NEW.created_at)
  THEN
    RETURN NULL;
  END IF;

  IF TG_OP <> 'INSERT' THEN
    previous_id := OLD.conversation_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    current_id := NEW.conversation_id;
  END IF;

  -- Skip the deleted parent during a cascade and take locks in a stable order
  -- when messages move between conversations during a merge.
  INSERT INTO public.ai_summary_content_versions AS revisions (conversation_id)
  SELECT c.id
  FROM public.conversations c
  WHERE c.id = ANY (ARRAY[previous_id, current_id])
  ORDER BY c.id
  ON CONFLICT (conversation_id) DO UPDATE SET version = revisions.version + 1;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.bump_ai_summary_content_version() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS bump_ai_summary_content_version ON public.messages;
CREATE TRIGGER bump_ai_summary_content_version
  AFTER INSERT OR DELETE OR UPDATE OF conversation_id, sender_type, content_type,
    content_text, media_url, template_name, interactive_payload, created_at ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.bump_ai_summary_content_version();

INSERT INTO public.ai_summary_content_versions (conversation_id)
SELECT DISTINCT conversation_id FROM public.messages
ON CONFLICT (conversation_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.ai_summary_jobs (
  conversation_id uuid PRIMARY KEY REFERENCES public.conversations(id) ON DELETE CASCADE,
  request_version bigint NOT NULL DEFAULT 1,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_ai_summary_jobs_available
  ON public.ai_summary_jobs (available_at, conversation_id);

ALTER TABLE public.ai_summary_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_summary_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ai_summary_jobs TO service_role;

CREATE OR REPLACE FUNCTION public.enqueue_ai_summary_job(target_conversation_id uuid)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  INSERT INTO public.ai_summary_jobs AS jobs (conversation_id)
  SELECT v.conversation_id
  FROM public.ai_summary_content_versions v
  LEFT JOIN public.ai_conversation_summaries s USING (conversation_id)
  WHERE v.conversation_id = target_conversation_id
    AND s.source_version IS DISTINCT FROM v.version
  ON CONFLICT (conversation_id) DO UPDATE
  SET request_version = jobs.request_version + 1,
      available_at = least(jobs.available_at, now());
$$;

CREATE OR REPLACE FUNCTION public.claim_ai_summary_job()
RETURNS TABLE (
  conversation_id uuid,
  request_version bigint,
  lease_token uuid,
  attempts integer
)
LANGUAGE sql
SET search_path = ''
AS $$
  WITH due AS (
    SELECT j.conversation_id
    FROM public.ai_summary_jobs j
    WHERE j.available_at <= now() AND (j.lease_until IS NULL OR j.lease_until <= now())
    ORDER BY j.available_at, j.conversation_id
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.ai_summary_jobs j
  SET lease_token = gen_random_uuid(),
      lease_until = now() + interval '5 minutes',
      attempts = j.attempts + 1
  FROM due
  WHERE j.conversation_id = due.conversation_id
  RETURNING j.conversation_id, j.request_version, j.lease_token, j.attempts;
$$;

CREATE OR REPLACE FUNCTION public.renew_ai_summary_job(target_conversation_id uuid, token uuid)
RETURNS boolean
LANGUAGE sql
SET search_path = ''
AS $$
  WITH renewed AS (
    UPDATE public.ai_summary_jobs
    SET lease_until = now() + interval '5 minutes'
    WHERE conversation_id = target_conversation_id AND lease_token = token AND lease_until > now()
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM renewed);
$$;

CREATE OR REPLACE FUNCTION public.finish_ai_summary_job(
  target_conversation_id uuid,
  token uuid,
  claimed_request_version bigint,
  summarized_version bigint DEFAULT NULL,
  fingerprint text DEFAULT NULL,
  summary_text text DEFAULT NULL,
  skipped_attachments text[] DEFAULT '{}'
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  current_request_version bigint;
BEGIN
  SELECT j.request_version INTO current_request_version
  FROM public.ai_summary_jobs j
  WHERE j.conversation_id = target_conversation_id
    AND j.lease_token = token AND j.lease_until > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF summary_text IS NOT NULL THEN
    INSERT INTO public.ai_conversation_summaries AS notes (
      conversation_id, note_text, unreadable_attachments, source_version, source_fingerprint
    ) VALUES (
      target_conversation_id, summary_text, skipped_attachments, summarized_version, fingerprint
    )
    ON CONFLICT (conversation_id) DO UPDATE
    SET note_text = excluded.note_text,
        unreadable_attachments = excluded.unreadable_attachments,
        source_version = excluded.source_version,
        source_fingerprint = excluded.source_fingerprint,
        updated_at = now()
    WHERE notes.source_version < excluded.source_version;
  ELSIF summarized_version IS NOT NULL THEN
    -- A change that was reverted still increments the revision. Record that
    -- revision without changing the note or its last summary timestamp.
    UPDATE public.ai_conversation_summaries
    SET source_version = summarized_version
    WHERE conversation_id = target_conversation_id
      AND source_version < summarized_version
      AND source_fingerprint = fingerprint;
  END IF;

  IF current_request_version = claimed_request_version THEN
    DELETE FROM public.ai_summary_jobs WHERE conversation_id = target_conversation_id;
  ELSE
    UPDATE public.ai_summary_jobs
    SET lease_token = NULL, lease_until = NULL, attempts = 0, available_at = now()
    WHERE conversation_id = target_conversation_id;
  END IF;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.retry_ai_summary_job(
  target_conversation_id uuid, token uuid, retry_after_seconds integer
)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  UPDATE public.ai_summary_jobs
  SET lease_token = NULL,
      lease_until = NULL,
      available_at = now() + make_interval(secs => greatest(1, least(retry_after_seconds, 3600)))
  WHERE conversation_id = target_conversation_id AND lease_token = token AND lease_until > now();
$$;

REVOKE ALL ON FUNCTION public.enqueue_ai_summary_job(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_ai_summary_job() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.renew_ai_summary_job(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_ai_summary_job(uuid, uuid, bigint, bigint, text, text, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.retry_ai_summary_job(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_ai_summary_job(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_ai_summary_job() TO service_role;
GRANT EXECUTE ON FUNCTION public.renew_ai_summary_job(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_ai_summary_job(uuid, uuid, bigint, bigint, text, text, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.retry_ai_summary_job(uuid, uuid, integer) TO service_role;

CREATE INDEX IF NOT EXISTS idx_messages_summary_conversation
  ON public.messages (conversation_id, id);

ALTER TABLE public.ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE public.ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'summary'));

NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  057_ai_summary_triggers.sql
-- ############################################################

-- A local daily deadline and a restartable keyset scan per opted-in account.
CREATE TABLE IF NOT EXISTS public.ai_summary_daily_state (
  account_id uuid PRIMARY KEY REFERENCES public.ai_configs(account_id) ON DELETE CASCADE,
  next_run_at timestamptz NOT NULL,
  scan_active boolean NOT NULL DEFAULT false,
  scan_after uuid,
  last_batch_at timestamptz
);

ALTER TABLE public.ai_summary_daily_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_summary_daily_state FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ai_summary_daily_state TO service_role;

CREATE INDEX IF NOT EXISTS idx_conversations_ai_summary_scan
  ON public.conversations (account_id, id);

-- Convert the account’s wall time to an instant for each local day.
-- On a DST change PostgreSQL resolves a nonexistent or repeated wall time;
-- the scan still starts once and moves to the next local day.
CREATE OR REPLACE FUNCTION public.next_ai_summary_deadline(
  after_time timestamptz, daily_time time without time zone, time_zone text
)
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH current_day AS (
    SELECT (after_time AT TIME ZONE time_zone)::date AS local_day
  )
  SELECT CASE
    WHEN (local_day + daily_time) AT TIME ZONE time_zone > after_time
      THEN (local_day + daily_time) AT TIME ZONE time_zone
    ELSE (local_day + 1 + daily_time) AT TIME ZONE time_zone
  END
  FROM current_day;
$$;

REVOKE ALL ON FUNCTION public.next_ai_summary_deadline(timestamptz, time, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_ai_summary_deadline(timestamptz, time, text) TO service_role;

CREATE OR REPLACE FUNCTION public.sync_ai_summary_daily_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND (OLD.is_active, OLD.summary_daily_enabled, OLD.summary_daily_time, OLD.summary_time_zone)
      IS NOT DISTINCT FROM
      (NEW.is_active, NEW.summary_daily_enabled, NEW.summary_daily_time, NEW.summary_time_zone)
  THEN
    RETURN NULL;
  END IF;

  IF NEW.is_active AND NEW.summary_daily_enabled THEN
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_timezone_names WHERE name = NEW.summary_time_zone) THEN
      RAISE EXCEPTION 'Invalid daily summary time zone: %', NEW.summary_time_zone USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.ai_summary_daily_state (account_id, next_run_at)
    VALUES (
      NEW.account_id,
      public.next_ai_summary_deadline(now(), NEW.summary_daily_time, NEW.summary_time_zone)
    )
    ON CONFLICT (account_id) DO UPDATE
    SET next_run_at = excluded.next_run_at,
        scan_active = false,
        scan_after = NULL,
        last_batch_at = NULL;
  ELSE
    DELETE FROM public.ai_summary_daily_state WHERE account_id = NEW.account_id;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_ai_summary_daily_state() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_ai_summary_daily_state ON public.ai_configs;
CREATE TRIGGER sync_ai_summary_daily_state
  AFTER INSERT OR UPDATE OF is_active, summary_daily_enabled, summary_daily_time, summary_time_zone
  ON public.ai_configs
  FOR EACH ROW EXECUTE FUNCTION public.sync_ai_summary_daily_state();

INSERT INTO public.ai_summary_daily_state (account_id, next_run_at)
SELECT c.account_id, public.next_ai_summary_deadline(now(), c.summary_daily_time, c.summary_time_zone)
FROM public.ai_configs c
JOIN pg_catalog.pg_timezone_names tz ON tz.name = c.summary_time_zone
WHERE c.is_active AND c.summary_daily_enabled
ON CONFLICT (account_id) DO NOTHING;

-- Manual and automated closes update the same row. Queue the work in that
-- transaction so a restart cannot lose an accepted transition to closed.
CREATE OR REPLACE FUNCTION public.enqueue_ai_summary_on_close()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT FROM public.ai_configs
    WHERE account_id = NEW.account_id AND is_active AND summary_on_close
  ) THEN
    PERFORM public.enqueue_ai_summary_job(NEW.id);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_ai_summary_on_close() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enqueue_ai_summary_on_close ON public.conversations;
CREATE TRIGGER enqueue_ai_summary_on_close
  AFTER UPDATE OF status ON public.conversations
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'closed')
  EXECUTE FUNCTION public.enqueue_ai_summary_on_close();

CREATE OR REPLACE FUNCTION public.enqueue_due_ai_summary_jobs(
  tick_at timestamptz DEFAULT now(), batch_size integer DEFAULT 200
)
RETURNS TABLE (scanned integer, queued integer)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  daily_state public.ai_summary_daily_state%ROWTYPE;
  daily_time time without time zone;
  time_zone text;
  page_limit integer := greatest(1, least(coalesce(batch_size, 200), 500));
  last_id uuid;
BEGIN
  SELECT s.* INTO daily_state
  FROM public.ai_summary_daily_state s
  WHERE s.scan_active OR s.next_run_at <= tick_at
  ORDER BY s.last_batch_at NULLS FIRST, s.next_run_at, s.account_id
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT c.summary_daily_time, c.summary_time_zone INTO daily_time, time_zone
  FROM public.ai_configs c
  WHERE c.account_id = daily_state.account_id AND c.is_active AND c.summary_daily_enabled;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- The current revision is already backfilled for historical chats. The
  -- same filter also keeps future scans limited to missing or changed notes.
  WITH batch AS MATERIALIZED (
    SELECT c.id
    FROM public.conversations c
    JOIN public.ai_summary_content_versions v ON v.conversation_id = c.id
    LEFT JOIN public.ai_conversation_summaries note ON note.conversation_id = c.id
    WHERE c.account_id = daily_state.account_id
      AND (daily_state.scan_after IS NULL OR c.id > daily_state.scan_after)
      AND note.source_version IS DISTINCT FROM v.version
    ORDER BY c.id
    LIMIT page_limit
  ), accepted AS (
    INSERT INTO public.ai_summary_jobs AS jobs (conversation_id)
    SELECT id FROM batch ORDER BY id
    ON CONFLICT (conversation_id) DO UPDATE
    SET request_version = jobs.request_version + 1
    RETURNING conversation_id
  )
  SELECT
    (SELECT count(*)::integer FROM batch),
    (SELECT count(*)::integer FROM accepted),
    (SELECT id FROM batch ORDER BY id DESC LIMIT 1)
  INTO scanned, queued, last_id;

  -- A skipped tick still runs its overdue scan. Coalesce missed days into
  -- the current snapshot and advance the next deadline in account time.
  UPDATE public.ai_summary_daily_state
  SET next_run_at = CASE WHEN daily_state.scan_active THEN daily_state.next_run_at
      ELSE public.next_ai_summary_deadline(tick_at, daily_time, time_zone) END,
      scan_active = scanned = page_limit,
      scan_after = CASE WHEN scanned = page_limit THEN last_id ELSE NULL END,
      last_batch_at = clock_timestamp()
  WHERE account_id = daily_state.account_id;

  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_due_ai_summary_jobs(timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_due_ai_summary_jobs(timestamptz, integer) TO service_role;

NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  058_whatsapp_media_message_lookup.sql
-- ############################################################

-- The cookie-authenticated media route resolves an opaque WhatsApp ID to
-- its inbox message before using the account’s shared Meta credentials.
CREATE INDEX IF NOT EXISTS idx_messages_whatsapp_media_url
  ON public.messages (media_url)
  WHERE media_url LIKE '/api/whatsapp/media/%';

-- ############################################################
-- ##  059_call_integrity.sql
-- ############################################################

-- Preserve the line which received the event, even if the company reconnects WhatsApp.
ALTER TABLE public.call_sessions
  ADD COLUMN phone_number_id text,
  ADD COLUMN outcome text CHECK (outcome IN ('accepted', 'missed', 'rejected', 'failed')),
  ADD COLUMN pre_accepted_at timestamptz,
  ADD COLUMN accept_started_at timestamptz,
  ADD COLUMN hangup_started_at timestamptz,
  -- Meta confirmed that the other party and the business are on the call.
  ADD COLUMN connected_at timestamptz,
  ADD COLUMN outgoing_sdp_answer text,
  -- Heartbeat of the browser holding the call.
  ADD COLUMN last_seen_at timestamptz;

UPDATE public.call_sessions AS s
SET phone_number_id = c.phone_number_id
FROM public.whatsapp_config AS c
WHERE c.account_id = s.account_id;

-- Finalize once with the call history in the same transaction. A terminate
-- arriving ahead of connect leaves a tombstone that a late offer cannot revive.
CREATE FUNCTION public.finish_whatsapp_call(
  p_account uuid, p_line text, p_call text, p_conversation uuid,
  p_contact uuid, p_duration integer, p_at timestamptz,
  p_signal text, p_direction text DEFAULT 'USER_INITIATED'
)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  s public.call_sessions;
  v_outcome text;
  v_message uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_config
    WHERE account_id = p_account AND phone_number_id = p_line
  ) THEN RETURN NULL; END IF;
  IF p_conversation IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account AND contact_id = p_contact
  ) THEN RETURN NULL; END IF;

  INSERT INTO public.call_sessions
    (account_id, phone_number_id, wa_call_id, conversation_id, contact_id,
     offer_sdp, status, expires_at, direction)
  VALUES (p_account, p_line, p_call, p_conversation, p_contact, '', 'ended', p_at, p_direction)
  ON CONFLICT (wa_call_id) DO NOTHING;

  SELECT * INTO s FROM public.call_sessions
  WHERE account_id = p_account AND phone_number_id = p_line AND wa_call_id = p_call
  FOR UPDATE;
  IF NOT FOUND OR s.outcome IS NOT NULL OR s.direction <> p_direction THEN RETURN NULL; END IF;

  v_outcome := CASE
    -- Meta also reports COMPLETED for calls nobody picked up. Only a
    -- duration or a confirmed connection proves that the call took place.
    WHEN p_duration > 0 OR s.connected_at IS NOT NULL THEN 'accepted'
    WHEN p_signal = 'rejected' OR s.end_reason IN ('rejected', 'rejected_by_agent') THEN 'rejected'
    WHEN s.direction = 'BUSINESS_INITIATED' THEN 'failed'
    ELSE 'missed'
  END;

  UPDATE public.call_sessions SET
    status = CASE WHEN v_outcome = 'rejected' THEN 'rejected'
                  WHEN v_outcome = 'failed' THEN 'failed' ELSE 'ended' END,
    outcome = v_outcome, ended_at = p_at,
    -- Keep the technical cause of a missed call for diagnosis.
    end_reason = CASE WHEN s.end_reason IN ('pre_accept_failed', 'accept_failed') THEN s.end_reason ELSE v_outcome END,
    duration_seconds = p_duration, offer_sdp = '', answer_sdp = NULL, outgoing_sdp_answer = NULL
  WHERE id = s.id;

  IF s.conversation_id IS NOT NULL THEN
    INSERT INTO public.messages
      (conversation_id, sender_type, sender_id, content_type, call_outcome,
       call_duration_seconds, message_id, status, created_at)
    VALUES (s.conversation_id,
      CASE WHEN s.direction = 'BUSINESS_INITIATED' THEN 'agent' ELSE 'customer' END,
      CASE WHEN s.direction = 'BUSINESS_INITIATED' THEN s.answered_by END,
      'call', v_outcome, p_duration, p_call, 'delivered', p_at)
    ON CONFLICT (message_id) WHERE content_type = 'call' DO NOTHING
    RETURNING id INTO v_message;

    IF v_message IS NOT NULL THEN
      UPDATE public.conversations SET
        last_message_text = CASE WHEN v_outcome = 'accepted' THEN
          '[call:accepted:' || p_duration::text || ']' ELSE '[call:' || v_outcome || ']' END,
        last_message_at = p_at, updated_at = now()
      WHERE id = s.conversation_id AND account_id = p_account
        AND (last_message_at IS NULL OR last_message_at <= p_at);
    END IF;
  END IF;
  RETURN s.id;
END
$$;

REVOKE ALL ON FUNCTION public.finish_whatsapp_call(uuid,text,text,uuid,uuid,integer,timestamptz,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_whatsapp_call(uuid,text,text,uuid,uuid,integer,timestamptz,text,text)
  TO service_role;

-- ############################################################
-- ##  060_supervisor_role.sql
-- ############################################################

-- Install the role in its own migration so PostgreSQL commits the enum
-- value before the permission configuration references it.
ALTER TYPE public.account_role_enum ADD VALUE IF NOT EXISTS 'supervisor' AFTER 'admin';

-- Confirma el valor nuevo del enum antes de que la 061 lo use.
COMMIT;

-- ############################################################
-- ##  061_workspace_permissions.sql
-- ############################################################

-- Tenant-local role overrides. Existing operational defaults are preserved.
CREATE OR REPLACE FUNCTION public.account_role_rank(value public.account_role_enum)
RETURNS integer
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE value
    WHEN 'owner' THEN 5
    WHEN 'admin' THEN 4
    WHEN 'supervisor' THEN 3
    WHEN 'agent' THEN 2
    WHEN 'viewer' THEN 1
    ELSE 0
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_account_member(
  target_account_id uuid,
  min_role public.account_role_enum DEFAULT 'viewer'
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      -- Same order as account_role_rank, inlined: policies run this per row.
      AND CASE p.account_role WHEN 'owner' THEN 5 WHEN 'admin' THEN 4 WHEN 'supervisor' THEN 3
            WHEN 'agent' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END
        >= CASE min_role WHEN 'owner' THEN 5 WHEN 'admin' THEN 4 WHEN 'supervisor' THEN 3
            WHEN 'agent' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END
  );
$$;

CREATE TABLE IF NOT EXISTS public.workspace_permission_rules (
  permission text PRIMARY KEY,
  default_min_role public.account_role_enum NOT NULL,
  grant_min_role public.account_role_enum NOT NULL
);

INSERT INTO public.workspace_permission_rules (permission, default_min_role, grant_min_role)
VALUES
  ('conversations.read', 'viewer', 'viewer'),
  ('conversations.write', 'agent', 'agent'),
  ('contacts.read', 'viewer', 'viewer'),
  ('contacts.write', 'agent', 'agent'),
  ('contacts.export', 'owner', 'supervisor'),
  ('pipeline.read', 'viewer', 'viewer'),
  ('pipeline.write', 'agent', 'agent'),
  ('reports.read', 'viewer', 'viewer'),
  ('members.read', 'viewer', 'viewer'),
  ('members.manage', 'owner', 'supervisor'),
  ('calls.control', 'agent', 'agent'),
  ('calls.read_own', 'agent', 'agent'),
  ('calls.read_team', 'supervisor', 'agent'),
  ('transcripts.read_own', 'agent', 'agent'),
  ('transcripts.read_team', 'supervisor', 'agent'),
  ('transcripts.export', 'supervisor', 'agent'),
  ('transcripts.delete', 'admin', 'admin'),
  ('transcripts.configure', 'admin', 'admin'),
  ('learning.propose', 'agent', 'agent'),
  ('learning.approve', 'admin', 'admin'),
  ('memory.write', 'agent', 'agent')
ON CONFLICT (permission) DO UPDATE SET
  default_min_role = EXCLUDED.default_min_role,
  grant_min_role = EXCLUDED.grant_min_role;

CREATE TABLE IF NOT EXISTS public.workspace_role_permissions (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  role public.account_role_enum NOT NULL CHECK (role <> 'owner'),
  permission text NOT NULL REFERENCES public.workspace_permission_rules(permission),
  allowed boolean NOT NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, role, permission)
);

ALTER TABLE public.workspace_permission_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_role_permissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workspace_permission_rules, public.workspace_role_permissions
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_permission_rules, public.workspace_role_permissions
  TO service_role;

CREATE OR REPLACE FUNCTION public.account_user_has_permission(
  target_account_id uuid, target_user_id uuid, target_permission text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce((
    SELECT public.account_role_rank(p.account_role) >= public.account_role_rank(rule.grant_min_role)
      AND coalesce(o.allowed, public.account_role_rank(p.account_role) >= public.account_role_rank(rule.default_min_role))
    FROM public.profiles p
    JOIN public.workspace_permission_rules rule ON rule.permission = target_permission
    LEFT JOIN public.workspace_role_permissions o
      ON o.account_id = p.account_id AND o.role = p.account_role AND o.permission = rule.permission
    WHERE p.user_id = target_user_id AND p.account_id = target_account_id
  ), false);
$$;

CREATE OR REPLACE FUNCTION public.has_account_permission(
  target_account_id uuid, target_permission text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.account_user_has_permission(target_account_id, auth.uid(), target_permission);
$$;

-- The caller’s account, if the permission is live. Inside a scalar subquery the
-- planner resolves it once per query. Calling has_account_permission for every
-- row made a 1,000-chat inbox twenty times slower.
CREATE OR REPLACE FUNCTION public.permitted_account(target_permission text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.account_id FROM public.profiles p
  WHERE p.user_id = auth.uid()
    AND public.account_user_has_permission(p.account_id, p.user_id, target_permission);
$$;
REVOKE ALL ON FUNCTION public.permitted_account(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.permitted_account(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_workspace_permissions(target_account_id uuid)
RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT rule.permission
  FROM public.workspace_permission_rules rule
  WHERE public.has_account_permission(target_account_id, rule.permission);
$$;

CREATE OR REPLACE FUNCTION public.get_workspace_permission_settings(target_account_id uuid)
RETURNS TABLE (
  permission text, role public.account_role_enum, default_allowed boolean,
  override_allowed boolean, configurable boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT rule.permission, roles.role,
    public.account_role_rank(roles.role) >= public.account_role_rank(rule.default_min_role),
    overrides.allowed,
    public.account_role_rank(roles.role) >= public.account_role_rank(rule.grant_min_role)
  FROM public.workspace_permission_rules rule
  CROSS JOIN unnest(enum_range(NULL::public.account_role_enum)) roles(role)
  LEFT JOIN public.workspace_role_permissions overrides
    ON overrides.account_id = target_account_id
    AND overrides.role = roles.role AND overrides.permission = rule.permission
  WHERE roles.role <> 'owner' AND public.is_account_member(target_account_id, 'admin');
$$;

CREATE OR REPLACE FUNCTION public.set_workspace_role_permission(
  target_account_id uuid, target_role public.account_role_enum, target_permission text, target_allowed boolean
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_account_member(target_account_id, 'admin') THEN
    RAISE EXCEPTION 'Permission settings require an administrator' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.workspace_permission_rules rule
    WHERE rule.permission = target_permission
      AND target_role <> 'owner'
      AND public.account_role_rank(target_role) >= public.account_role_rank(rule.grant_min_role)
  ) THEN
    RAISE EXCEPTION 'Invalid permission for the selected role' USING ERRCODE = '22023';
  END IF;
  IF target_allowed IS NULL THEN
    DELETE FROM public.workspace_role_permissions
    WHERE account_id = target_account_id AND role = target_role AND permission = target_permission;
  ELSE
    INSERT INTO public.workspace_role_permissions (account_id, role, permission, allowed, updated_by)
      VALUES (target_account_id, target_role, target_permission, target_allowed, auth.uid())
      ON CONFLICT (account_id, role, permission) DO UPDATE
      SET allowed = EXCLUDED.allowed, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.account_user_has_permission(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.account_user_has_permission(uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.has_account_permission(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_account_permission(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.get_workspace_permissions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_workspace_permissions(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_workspace_permission_settings(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_workspace_permission_settings(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.set_workspace_role_permission(uuid, public.account_role_enum, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_workspace_role_permission(uuid, public.account_role_enum, text, boolean)
  TO authenticated;

-- Restrictive policies intersect the existing role, owner and tenant
-- restrictions. This also covers raw PostgREST and Realtime row visibility.
DO $$
DECLARE
  rule record;
BEGIN
  FOR rule IN SELECT * FROM (VALUES
    ('conversations', 'conversations', 'account_id', true),
    ('messages', 'conversations', '(SELECT account_id FROM public.conversations WHERE id = messages.conversation_id)', true),
    ('message_reactions', 'conversations',
      '(SELECT c.account_id FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id WHERE m.id = message_reactions.message_id)', true),
    ('ai_conversation_summaries', 'conversations',
      '(SELECT account_id FROM public.conversations WHERE id = ai_conversation_summaries.conversation_id)', false),
    ('contacts', 'contacts', 'account_id', true),
    ('contact_notes', 'contacts', 'account_id', true),
    ('contact_tasks', 'contacts', 'account_id', true),
    ('contact_custom_values', 'contacts', '(SELECT account_id FROM public.contacts WHERE id = contact_custom_values.contact_id)', true),
    ('contact_tags', 'contacts', '(SELECT account_id FROM public.contacts WHERE id = contact_tags.contact_id)', true),
    ('pipelines', 'pipeline', 'account_id', true),
    ('pipeline_stages', 'pipeline', '(SELECT account_id FROM public.pipelines WHERE id = pipeline_stages.pipeline_id)', true),
    ('deals', 'pipeline', 'account_id', true),
    ('flow_runs', 'conversations', 'account_id', false),
    ('flow_run_events', 'conversations', '(SELECT account_id FROM public.flow_runs WHERE id = flow_run_events.flow_run_id)', false),
    ('ad_campaigns', 'reports', 'account_id', false),
    ('ad_entities', 'reports', 'account_id', false),
    ('ad_metrics_daily', 'reports', 'account_id', false)
  ) AS rule_entries(tablename, permission_namespace, account_expression, manage_writes)
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS workspace_read ON public.%I', rule.tablename);
    EXECUTE format(
      'CREATE POLICY workspace_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((%s) = (SELECT public.permitted_account(%L)))',
      rule.tablename, rule.account_expression, rule.permission_namespace || '.read'
    );
    IF rule.manage_writes THEN
      EXECUTE format('DROP POLICY IF EXISTS workspace_insert ON public.%I', rule.tablename);
      EXECUTE format('DROP POLICY IF EXISTS workspace_update ON public.%I', rule.tablename);
      EXECUTE format('DROP POLICY IF EXISTS workspace_delete ON public.%I', rule.tablename);
      EXECUTE format(
        'CREATE POLICY workspace_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.has_account_permission(%s, %L) AND public.has_account_permission(%s, %L))',
        rule.tablename, rule.account_expression, rule.permission_namespace || '.read',
        rule.account_expression, rule.permission_namespace || '.write'
      );
      EXECUTE format(
        'CREATE POLICY workspace_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.has_account_permission(%s, %L)) WITH CHECK (public.has_account_permission(%s, %L))',
        rule.tablename, rule.account_expression, rule.permission_namespace || '.write',
        rule.account_expression, rule.permission_namespace || '.write'
      );
      EXECUTE format(
        'CREATE POLICY workspace_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (public.has_account_permission(%s, %L))',
        rule.tablename, rule.account_expression, rule.permission_namespace || '.write'
      );
    END IF;
  END LOOP;
END;
$$;

-- The existing tenant policy already ties each message to the account through
-- its conversation. Repeating that lookup for every row is only cost.
ALTER POLICY workspace_read ON public.messages
  USING ((SELECT public.permitted_account('conversations.read')) IS NOT NULL);

-- Automations run with the service role. Clients write them through the API,
-- which records the real author and checks the permission behind each step.
REVOKE INSERT, UPDATE, DELETE ON public.automations, public.automation_steps FROM anon, authenticated;

-- The inbox acknowledgement RPC runs as its owner and therefore also
-- needs an explicit check against the same action permissions.
CREATE OR REPLACE FUNCTION public.acknowledge_inbox_messages(p_conversation_id uuid, p_message_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.conversations;
BEGIN
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation_id FOR NO KEY UPDATE;
  IF NOT FOUND OR NOT public.has_account_permission(c.account_id, 'conversations.read')
    OR NOT public.has_account_permission(c.account_id, 'conversations.write') THEN
    RAISE EXCEPTION 'Conversation not available for acknowledgement' USING ERRCODE = '42501';
  END IF;
  IF p_message_ids IS NULL OR cardinality(p_message_ids) > 500 OR array_position(p_message_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Expected at most 500 message IDs' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.messages WHERE id = ANY(p_message_ids) AND conversation_id <> p_conversation_id) THEN
    RAISE EXCEPTION 'Message does not belong to conversation' USING ERRCODE = '22023';
  END IF;
  UPDATE public.messages SET inbox_unread = false
    WHERE conversation_id = p_conversation_id AND id = ANY(p_message_ids) AND inbox_unread;
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation_id;
  -- Missing/deleted IDs are terminal too. Retrying an already committed batch
  -- returns the same acknowledgement without touching any row.
  RETURN jsonb_build_object('acknowledged_ids', p_message_ids,
    'conversation_id', c.id, 'unread_count', c.unread_count, 'unread_revision', c.unread_revision);
END $$;
REVOKE ALL ON FUNCTION public.acknowledge_inbox_messages(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acknowledge_inbox_messages(uuid, uuid[]) TO authenticated;


-- Delegation can manage agents and viewers. An account administrator can
-- also manage supervisors when delegated. Owners retain the role ceiling.
CREATE OR REPLACE FUNCTION public.can_manage_account_role(
  target_account_id uuid, target_role public.account_role_enum
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.has_account_permission(target_account_id, 'members.manage')
    AND public.has_account_permission(target_account_id, 'members.read')
    AND target_role <> 'owner'
    AND EXISTS (
      SELECT 1 FROM public.profiles actor
      WHERE actor.user_id = auth.uid()
        AND actor.account_id = target_account_id
        AND public.account_role_rank(actor.account_role) > public.account_role_rank(target_role)
    );
$$;
REVOKE ALL ON FUNCTION public.can_manage_account_role(uuid, public.account_role_enum)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_account_role(uuid, public.account_role_enum)
  TO authenticated;

DROP POLICY IF EXISTS account_invitations_select ON public.account_invitations;
DROP POLICY IF EXISTS account_invitations_modify ON public.account_invitations;
DROP POLICY IF EXISTS account_invitations_insert ON public.account_invitations;
DROP POLICY IF EXISTS account_invitations_delete ON public.account_invitations;
CREATE POLICY account_invitations_select ON public.account_invitations FOR SELECT TO authenticated
  USING (public.can_manage_account_role(account_id, role));
CREATE POLICY account_invitations_insert ON public.account_invitations FOR INSERT TO authenticated
  WITH CHECK (
    public.can_manage_account_role(account_id, role)
    AND created_by_user_id = auth.uid() AND accepted_at IS NULL AND accepted_by_user_id IS NULL
  );
CREATE POLICY account_invitations_delete ON public.account_invitations FOR DELETE TO authenticated
  USING (public.can_manage_account_role(account_id, role) AND accepted_at IS NULL);

-- A pending link stops working when its author can no longer invite that role.
CREATE OR REPLACE FUNCTION public.invitation_author_can_invite(
  p_account uuid, p_author uuid, p_role public.account_role_enum
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.account_user_has_permission(p_account, p_author, 'members.manage')
    AND EXISTS (
      SELECT 1 FROM public.profiles p WHERE p.user_id = p_author AND p.account_id = p_account
        AND public.account_role_rank(p.account_role) > public.account_role_rank(p_role)
    );
$$;
REVOKE ALL ON FUNCTION public.invitation_author_can_invite(uuid, uuid, public.account_role_enum)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_invitation_author() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.invitation_author_can_invite(NEW.account_id, NEW.created_by_user_id, NEW.role) THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_invitation_author() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS check_invitation_author ON public.account_invitations;
CREATE TRIGGER check_invitation_author BEFORE UPDATE OF accepted_at ON public.account_invitations
  FOR EACH ROW WHEN (OLD.accepted_at IS NULL AND NEW.accepted_at IS NOT NULL)
  EXECUTE FUNCTION public.check_invitation_author();

-- The join page and the sign-up that follows it must agree with the redemption,
-- or the guest would end up with a login and no team.
CREATE OR REPLACE FUNCTION public.peek_invitation(p_token_hash text) RETURNS json
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  inv public.account_invitations;
BEGIN
  SELECT * INTO inv FROM public.account_invitations WHERE token_hash = p_token_hash;
  IF NOT FOUND THEN RETURN json_build_object('ok', false, 'reason', 'not_found'); END IF;
  IF inv.accepted_at IS NOT NULL THEN RETURN json_build_object('ok', false, 'reason', 'used'); END IF;
  IF inv.expires_at <= now() THEN RETURN json_build_object('ok', false, 'reason', 'expired'); END IF;
  IF NOT public.invitation_author_can_invite(inv.account_id, inv.created_by_user_id, inv.role) THEN
    RETURN json_build_object('ok', false, 'reason', 'not_found');
  END IF;
  RETURN json_build_object('ok', true, 'role', inv.role, 'expires_at', inv.expires_at,
    'account_name', (SELECT name FROM public.accounts WHERE id = inv.account_id));
END;
$$;

CREATE OR REPLACE FUNCTION public.set_member_role(
  p_user_id UUID,
  p_new_role account_role_enum
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id
  INTO v_caller_account_id
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_account_permission(v_caller_account_id, 'members.manage') THEN
    RAISE EXCEPTION 'Member management is disabled for this role' USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id FOR UPDATE;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.can_manage_account_role(v_caller_account_id, v_target_role)
    OR p_new_role IS NULL
    OR NOT public.can_manage_account_role(v_caller_account_id, p_new_role)
  THEN
    RAISE EXCEPTION 'Target role is outside your authority' USING ERRCODE = '42501';
  END IF;

  UPDATE profiles
  SET account_role = p_new_role
  WHERE user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_account_member(
  p_user_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id
  INTO v_caller_account_id
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_account_permission(v_caller_account_id, 'members.manage') THEN
    RAISE EXCEPTION 'Member management is disabled for this role' USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id FOR UPDATE;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.can_manage_account_role(v_caller_account_id, v_target_role) THEN
    RAISE EXCEPTION 'Target role is outside your authority' USING ERRCODE = '42501';
  END IF;

  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

-- Only owners can access the raw integration row. Operational routes
-- resolve credentials on the server after authorizing their action.
DROP POLICY IF EXISTS whatsapp_config_select ON public.whatsapp_config;
CREATE POLICY whatsapp_config_select ON public.whatsapp_config FOR SELECT TO authenticated
  USING (public.is_account_member(account_id, 'owner'));

CREATE OR REPLACE FUNCTION public.get_whatsapp_connection_status(target_account_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.status::text FROM public.whatsapp_config c
  WHERE c.account_id = target_account_id AND public.is_account_member(c.account_id);
$$;
REVOKE ALL ON FUNCTION public.get_whatsapp_connection_status(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_whatsapp_connection_status(uuid) TO authenticated;

-- Ads reports can see safe metadata. Authenticated clients never need
-- to retrieve a copy of the encrypted integration token.
REVOKE SELECT ON public.ad_accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, account_id, platform, external_id, name, currency, token_expires_at,
  status, last_error, last_synced_at, created_by, created_at, updated_at, timezone
) ON public.ad_accounts TO authenticated;

-- The signed-in member always needs their own profile to resolve the
-- account. Team roster visibility follows its separate permission.
DROP POLICY IF EXISTS workspace_member_read ON public.profiles;
CREATE POLICY workspace_member_read ON public.profiles AS RESTRICTIVE FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.has_account_permission(account_id, 'members.read'));

-- A notification can outlive the access that allowed it to be created.
-- Its original recipient must still belong to the account and retain
-- access to the underlying resource before reading it over API/Realtime.
DROP POLICY IF EXISTS workspace_notification_read ON public.notifications;
CREATE POLICY workspace_notification_read ON public.notifications AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    public.is_account_member(account_id)
    AND CASE
      WHEN type IN ('conversation_assigned', 'ai_handoff', 'incoming_message') THEN
        public.has_account_permission(account_id, 'conversations.read')
      WHEN type = 'deal_assigned' THEN public.has_account_permission(account_id, 'pipeline.read')
      WHEN type = 'missed_call' THEN public.has_account_permission(account_id, 'calls.control')
      WHEN type = 'task_due' THEN public.has_account_permission(account_id, 'contacts.read')
      ELSE true
    END
  );

NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  062_ai_conversation_continuity.sql
-- ############################################################

-- Preserve existing configured caps and protect all legacy pauses.
ALTER TABLE public.ai_configs
  ALTER COLUMN auto_reply_max_per_conversation SET DEFAULT 50,
  ADD COLUMN IF NOT EXISTS auto_reply_unlimited boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auto_reply_reset_hours integer NOT NULL DEFAULT 24 CHECK (auto_reply_reset_hours BETWEEN 1 AND 720),
  ADD COLUMN IF NOT EXISTS auto_reply_resume_idle boolean NOT NULL DEFAULT true;

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS ai_pause_reason text CHECK (ai_pause_reason IN (
    'commercial_closed', 'inactive', 'reply_limit', 'technical', 'manual',
    'medical', 'complaint', 'human_requested', 'needs_human', 'legacy'
  )),
  ADD COLUMN IF NOT EXISTS ai_paused_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_paused_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ai_last_inbound_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_dispatch_id uuid;

UPDATE public.conversations
SET ai_pause_reason = 'legacy'
WHERE ai_autoreply_disabled AND ai_pause_reason IS NULL;

CREATE TABLE IF NOT EXISTS public.ai_conversation_state_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  previous_reason text,
  next_reason text,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_conversation_state_events_lookup
  ON public.ai_conversation_state_events(account_id, conversation_id, created_at DESC);
GRANT SELECT ON public.ai_conversation_state_events TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_conversation_state_events TO service_role;
ALTER TABLE public.ai_conversation_state_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_conversation_state_events_select ON public.ai_conversation_state_events
  FOR SELECT TO authenticated USING (
    public.has_account_permission(account_id, 'conversations.read') AND
    EXISTS (SELECT 1 FROM public.conversations c
            WHERE c.id = conversation_id AND c.account_id = ai_conversation_state_events.account_id)
  );

CREATE OR REPLACE FUNCTION public.audit_ai_conversation_state() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.ai_pause_reason IS NULL AND NOT OLD.ai_autoreply_disabled
     AND NEW.status = 'closed' AND OLD.status <> 'closed'
     AND NEW.assigned_agent_id IS NULL AND NOT NEW.ai_autoreply_disabled THEN
    NEW.ai_pause_reason := 'commercial_closed';
    NEW.ai_autoreply_disabled := true;
  END IF;
  IF NEW.ai_autoreply_disabled AND NEW.ai_pause_reason IS NULL THEN
    NEW.ai_pause_reason := 'manual';
  ELSIF NOT NEW.ai_autoreply_disabled THEN
    NEW.ai_pause_reason := NULL;
  END IF;

  IF NEW.ai_pause_reason IS DISTINCT FROM OLD.ai_pause_reason
     OR NEW.ai_autoreply_disabled IS DISTINCT FROM OLD.ai_autoreply_disabled THEN
    NEW.ai_paused_at := CASE WHEN NEW.ai_autoreply_disabled THEN now() END;
    NEW.ai_paused_by := CASE WHEN NEW.ai_autoreply_disabled THEN auth.uid() END;
    INSERT INTO public.ai_conversation_state_events
      (account_id, conversation_id, previous_reason, next_reason, actor_user_id)
    VALUES (NEW.account_id, NEW.id, OLD.ai_pause_reason, NEW.ai_pause_reason, auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS audit_ai_conversation_state ON public.conversations;
CREATE TRIGGER audit_ai_conversation_state
  BEFORE UPDATE OF ai_autoreply_disabled, ai_pause_reason, status ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.audit_ai_conversation_state();
REVOKE EXECUTE ON FUNCTION public.audit_ai_conversation_state() FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.ai_reply_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  source_kind text NOT NULL CHECK (source_kind IN ('message', 'missed_call')),
  source_id text NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 512),
  activity_at timestamptz NOT NULL,
  send_reserved boolean NOT NULL DEFAULT false,
  UNIQUE(account_id, conversation_id, source_kind, source_id)
);
REVOKE ALL ON public.ai_reply_dispatches FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_reply_dispatches TO service_role;
ALTER TABLE public.ai_reply_dispatches ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.begin_ai_reply(
  p_account uuid, p_conversation uuid, p_contact uuid, p_kind text,
  p_source text, p_activity timestamptz
) RETURNS TABLE(dispatch_id uuid, decision text, reply_count integer)
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  cfg public.ai_configs%ROWTYPE;
  job_id uuid;
  renew boolean;
  activity timestamptz := least(p_activity, now());
BEGIN
  SELECT * INTO c FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account AND contact_id = p_contact FOR UPDATE;
  IF NOT FOUND OR c.assigned_agent_id IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account)
     OR (c.ai_last_inbound_at IS NOT NULL AND c.ai_last_inbound_at > activity) THEN RETURN; END IF;
  SELECT * INTO cfg FROM public.ai_configs
    WHERE account_id = p_account AND is_active AND auto_reply_enabled;
  IF NOT FOUND OR activity IS NULL OR activity < now() - interval '24 hours' THEN RETURN; END IF;
  renew := c.ai_last_inbound_at IS NOT NULL
    AND c.ai_last_inbound_at <= activity - make_interval(hours => cfg.auto_reply_reset_hours);

  -- A pause without a recorded reason is protected too.
  IF c.ai_autoreply_disabled AND (
    c.ai_pause_reason = 'commercial_closed'
    OR (c.ai_pause_reason = 'inactive' AND (p_kind = 'missed_call' OR cfg.auto_reply_resume_idle))
    OR (c.ai_pause_reason = 'reply_limit' AND (renew OR cfg.auto_reply_unlimited))
    OR (c.ai_pause_reason = 'technical' AND renew AND cfg.auto_reply_resume_idle)
  ) IS NOT TRUE THEN
    -- Trickle traffic during a quota pause restarts the inactivity timer.
    IF c.ai_pause_reason = 'reply_limit' THEN
      UPDATE public.conversations SET ai_last_inbound_at = activity WHERE id = c.id;
    END IF;
    RETURN;
  END IF;

  INSERT INTO public.ai_reply_dispatches(account_id, conversation_id, source_kind, source_id, activity_at)
    VALUES (p_account, p_conversation, p_kind, p_source, activity)
    ON CONFLICT (account_id, conversation_id, source_kind, source_id) DO NOTHING
    RETURNING id INTO job_id;
  IF job_id IS NULL THEN RETURN; END IF;
  IF renew THEN c.ai_reply_count := 0; END IF;

  UPDATE public.conversations SET
    ai_dispatch_id = job_id,
    ai_last_inbound_at = activity,
    ai_reply_count = c.ai_reply_count,
    ai_autoreply_disabled = false,
    ai_pause_reason = NULL,
    ai_handoff_summary = CASE WHEN c.ai_autoreply_disabled THEN NULL ELSE c.ai_handoff_summary END,
    status = CASE WHEN c.status = 'closed' THEN 'open' ELSE c.status END
    WHERE id = c.id;

  RETURN QUERY SELECT job_id,
    CASE WHEN NOT cfg.auto_reply_unlimited AND c.ai_reply_count >= cfg.auto_reply_max_per_conversation
      THEN 'limit' ELSE 'reply' END,
    c.ai_reply_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_ai_reply(
  p_account uuid, p_conversation uuid, p_dispatch uuid, p_transfer boolean
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  cfg public.ai_configs%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account FOR UPDATE;
  IF NOT FOUND OR c.ai_dispatch_id IS DISTINCT FROM p_dispatch
     OR c.ai_autoreply_disabled OR c.assigned_agent_id IS NOT NULL THEN RETURN false; END IF;
  SELECT * INTO cfg FROM public.ai_configs WHERE account_id = p_account AND is_active AND auto_reply_enabled;
  IF NOT FOUND OR (NOT p_transfer AND NOT cfg.auto_reply_unlimited
       AND c.ai_reply_count >= cfg.auto_reply_max_per_conversation) THEN RETURN false; END IF;
  UPDATE public.ai_reply_dispatches SET send_reserved = true
    WHERE id = p_dispatch AND conversation_id = p_conversation AND account_id = p_account AND NOT send_reserved;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT p_transfer THEN
    UPDATE public.conversations SET ai_reply_count = least(c.ai_reply_count::bigint + 1, 2147483647)
      WHERE id = c.id;
  END IF;
  RETURN true;
END;
$$;

-- The assignment path has its own durable trigger. Unassigned handoffs
-- notify the account’s agent queue directly.
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned', 'task_due', 'ai_handoff'));

CREATE OR REPLACE FUNCTION public.finish_ai_handoff(
  p_account uuid, p_conversation uuid, p_dispatch uuid, p_reason text,
  p_summary text, p_target uuid
) RETURNS SETOF uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  recipients uuid[];
BEGIN
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation AND account_id = p_account FOR UPDATE;
  IF NOT FOUND OR c.ai_dispatch_id IS DISTINCT FROM p_dispatch
     OR c.ai_autoreply_disabled OR c.assigned_agent_id IS NOT NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = p_target AND p.account_id = p_account
       AND p.account_role::text IN ('agent','supervisor','admin','owner')) THEN p_target := NULL; END IF;
  UPDATE public.conversations SET ai_autoreply_disabled = true, ai_pause_reason = p_reason,
    ai_handoff_summary = p_summary, assigned_agent_id = p_target, ai_dispatch_id = NULL
    WHERE id = c.id;
  IF p_target IS NOT NULL THEN
    RETURN NEXT p_target;
    RETURN;
  END IF;
  SELECT ARRAY(SELECT p.user_id FROM public.profiles p WHERE p.account_id = p_account
    AND p.account_role::text IN ('agent','supervisor','admin','owner')) INTO recipients;
  INSERT INTO public.notifications(account_id, user_id, type, conversation_id, contact_id, title, body)
    SELECT p_account, recipient, 'ai_handoff', c.id, c.contact_id,
      'Conversación pendiente de atención', 'Revisa el motivo de la transferencia en la bandeja.'
      FROM unnest(recipients) AS recipient;
  RETURN QUERY SELECT unnest(recipients);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.begin_ai_reply(uuid, uuid, uuid, text, text, timestamptz),
  public.reserve_ai_reply(uuid, uuid, uuid, boolean),
  public.finish_ai_handoff(uuid, uuid, uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_ai_reply(uuid, uuid, uuid, text, text, timestamptz),
  public.reserve_ai_reply(uuid, uuid, uuid, boolean),
  public.finish_ai_handoff(uuid, uuid, uuid, text, text, uuid) TO service_role;

-- ############################################################
-- ##  063_supervised_learning_memory.sql
-- ############################################################

ALTER TABLE public.ai_configs
  ADD COLUMN IF NOT EXISTS commercial_memory_days integer NOT NULL DEFAULT 180
  CHECK (commercial_memory_days BETWEEN 1 AND 365);

-- Composite FKs make even a service-role programming error fail closed.
CREATE UNIQUE INDEX IF NOT EXISTS contacts_id_account_unique ON public.contacts(id, account_id);
CREATE UNIQUE INDEX IF NOT EXISTS conversations_id_account_unique ON public.conversations(id, account_id);

CREATE TABLE IF NOT EXISTS public.ai_contact_memory (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('name','product','interest','preference')),
  value text CHECK (char_length(value) BETWEEN 1 AND 120),
  source text NOT NULL CHECK (source IN ('customer_message','manual')),
  source_message_id text,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (account_id, contact_id, kind),
  FOREIGN KEY (contact_id, account_id) REFERENCES public.contacts(id, account_id) ON DELETE CASCADE
);
GRANT SELECT ON public.ai_contact_memory TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_contact_memory TO service_role;
ALTER TABLE public.ai_contact_memory ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_contact_memory_read ON public.ai_contact_memory FOR SELECT TO authenticated USING (
  public.has_account_permission(account_id, 'contacts.read')
  AND value IS NOT NULL AND expires_at > now()
);

CREATE TABLE IF NOT EXISTS public.ai_learning_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('agent','gap','correction')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  content text NOT NULL CHECK (char_length(content) <= 4000),
  proposed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','rejected')),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  document_id uuid REFERENCES public.ai_knowledge_documents(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conversation_id, account_id) REFERENCES public.conversations(id, account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ai_learning_proposals_pending
  ON public.ai_learning_proposals(account_id, state, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ai_learning_proposals_one_automated_pending
  ON public.ai_learning_proposals(account_id, conversation_id, source)
  WHERE state = 'pending' AND source <> 'agent';
GRANT SELECT ON public.ai_learning_proposals TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_learning_proposals TO service_role;
ALTER TABLE public.ai_learning_proposals ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_learning_proposals_read ON public.ai_learning_proposals FOR SELECT TO authenticated USING (
  public.has_account_permission(account_id, 'learning.approve')
  OR (proposed_by = auth.uid() AND public.has_account_permission(account_id, 'learning.propose'))
);

-- Atomically publish the reviewed text and its lexical index. No pending
-- text is put in either knowledge table, and no external embedding call is
-- needed to complete approval.
CREATE OR REPLACE FUNCTION public.review_ai_learning(
  p_account uuid, p_proposal uuid, p_user uuid, p_approve boolean,
  p_title text, p_content text
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  proposal public.ai_learning_proposals%ROWTYPE;
  document uuid;
BEGIN
  SELECT * INTO proposal FROM public.ai_learning_proposals
    WHERE account_id = p_account AND id = p_proposal AND state = 'pending' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE account_id = p_account AND user_id = p_user
      AND account_role::text IN ('owner','admin')
  ) THEN RETURN false; END IF;
  IF p_approve THEN
    IF char_length(trim(p_title)) NOT BETWEEN 1 AND 160
       OR char_length(trim(p_content)) NOT BETWEEN 1 AND 4000 THEN RETURN false; END IF;
    INSERT INTO public.ai_knowledge_documents(account_id, created_by, title, content)
      VALUES (p_account, p_user, p_title, p_content) RETURNING id INTO document;
    INSERT INTO public.ai_knowledge_chunks(account_id, document_id, chunk_index, content)
      VALUES (p_account, document, 0, p_content);
  END IF;
  UPDATE public.ai_learning_proposals SET
    state = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
    title = CASE WHEN p_approve THEN p_title ELSE title END,
    content = CASE WHEN p_approve THEN p_content ELSE content END,
    reviewed_by = p_user, reviewed_at = now(), document_id = document
    WHERE id = proposal.id;
  RETURN true;
END;
$$;

-- Keep manual corrections and deletions sticky when the model learns a
-- value again. A conversation refreshes expiry only for live rows.
CREATE OR REPLACE FUNCTION public.remember_ai_contact(
  p_account uuid, p_contact uuid, p_message text, p_values jsonb, p_activity timestamptz
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  ttl integer;
  expiry timestamptz;
BEGIN
  SELECT commercial_memory_days INTO ttl FROM public.ai_configs WHERE account_id = p_account;
  expiry := LEAST(p_activity, now()) + make_interval(days => coalesce(ttl, 180));
  UPDATE public.ai_contact_memory SET expires_at = GREATEST(expires_at, expiry)
    WHERE account_id = p_account AND contact_id = p_contact AND value IS NOT NULL AND expires_at > now();
  INSERT INTO public.ai_contact_memory(account_id, contact_id, kind, value, source, source_message_id, expires_at)
    SELECT p_account, p_contact, item.key, item.value, 'customer_message', p_message, expiry
    FROM jsonb_each_text(p_values) AS item
    ON CONFLICT (account_id, contact_id, kind) DO UPDATE SET
      value = EXCLUDED.value, source_message_id = EXCLUDED.source_message_id,
      expires_at = EXCLUDED.expires_at, updated_at = now()
    WHERE ai_contact_memory.source = 'customer_message'
      AND ai_contact_memory.value IS NOT NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.review_ai_learning(uuid, uuid, uuid, boolean, text, text),
  public.remember_ai_contact(uuid, uuid, text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_ai_learning(uuid, uuid, uuid, boolean, text, text),
  public.remember_ai_contact(uuid, uuid, text, jsonb, timestamptz) TO service_role;

-- ############################################################
-- ##  064_ai_privacy_controls.sql
-- ############################################################

-- Browser clients can observe activation but do not need the encrypted
-- integration credentials. Owner integration changes and administrator
-- policy changes go through the server.
REVOKE ALL ON public.ai_configs FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, account_id, is_active, auto_reply_enabled) ON public.ai_configs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_configs TO service_role;

CREATE INDEX IF NOT EXISTS ai_contact_memory_expiry ON public.ai_contact_memory(expires_at) WHERE value IS NOT NULL;

CREATE OR REPLACE FUNCTION public.refresh_ai_memory_on_interaction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.content_type = 'call' OR NEW.sender_type NOT IN ('customer', 'agent') THEN RETURN NEW; END IF;
  UPDATE public.ai_contact_memory memory
    SET expires_at = GREATEST(memory.expires_at, NEW.created_at + make_interval(days => cfg.commercial_memory_days))
    FROM public.conversations c JOIN public.ai_configs cfg ON cfg.account_id = c.account_id
    WHERE c.id = NEW.conversation_id AND memory.account_id = c.account_id AND memory.contact_id = c.contact_id
      AND memory.value IS NOT NULL AND memory.expires_at > now();
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.refresh_ai_memory_on_interaction() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS refresh_ai_memory_on_interaction ON public.messages;
CREATE TRIGGER refresh_ai_memory_on_interaction AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.refresh_ai_memory_on_interaction();

CREATE OR REPLACE FUNCTION public.prune_expired_ai_memory() RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  DELETE FROM public.ai_contact_memory
  WHERE (account_id, contact_id, kind) IN (
    SELECT account_id, contact_id, kind FROM public.ai_contact_memory
      WHERE value IS NOT NULL AND expires_at <= now() ORDER BY expires_at LIMIT 500
      FOR UPDATE SKIP LOCKED
  )
$$;
REVOKE EXECUTE ON FUNCTION public.prune_expired_ai_memory() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_expired_ai_memory() TO service_role;

-- ############################################################
-- ##  065_call_distribution.sql
-- ############################################################

ALTER TABLE public.call_sessions DROP CONSTRAINT call_sessions_direction_check;
ALTER TABLE public.call_sessions ADD CHECK (direction IN ('USER_INITIATED', 'BUSINESS_INITIATED'));
ALTER TABLE public.call_sessions ADD COLUMN priority_until timestamptz,
  ADD COLUMN assigned_at_ring uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN escalated_at timestamptz,
  ADD COLUMN followup_started_at timestamptz,
  ADD COLUMN transcription_skipped boolean NOT NULL DEFAULT false;

CREATE TABLE public.call_workspace_settings (
  account_id uuid PRIMARY KEY REFERENCES public.accounts ON DELETE CASCADE,
  phone_number_id text NOT NULL,
  distribution_enabled boolean NOT NULL DEFAULT false,
  outbound_enabled boolean NOT NULL DEFAULT false,
  priority_seconds smallint NOT NULL DEFAULT 15 CHECK (priority_seconds BETWEEN 0 AND 25),
  callback_minutes smallint NOT NULL DEFAULT 30 CHECK (callback_minutes BETWEEN 5 AND 480),
  timezone text NOT NULL DEFAULT 'UTC',
  weekdays smallint[] NOT NULL DEFAULT '{1,2,3,4,5}',
  work_start time NOT NULL DEFAULT '09:00',
  work_end time NOT NULL DEFAULT '18:00',
  CHECK (work_end > work_start AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[] AND cardinality(weekdays) > 0)
);
ALTER TABLE public.call_workspace_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_workspace_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.call_workspace_settings TO service_role;

CREATE TABLE public.call_agent_schedule (
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  weekdays smallint[],
  work_start time,
  work_end time,
  pause_until timestamptz,
  available_until timestamptz,
  PRIMARY KEY (account_id, user_id),
  CHECK (weekdays IS NULL OR (cardinality(weekdays) > 0 AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[])),
  CHECK ((work_start IS NULL AND work_end IS NULL) OR (work_start IS NOT NULL AND work_end > work_start))
);
ALTER TABLE public.call_agent_schedule ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_agent_schedule FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.call_agent_schedule TO service_role;

CREATE FUNCTION public.call_available_agents(p_account uuid, p_at timestamptz)
RETURNS SETOF uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p.user_id FROM public.profiles p
    JOIN public.call_workspace_settings w ON w.account_id = p.account_id AND w.distribution_enabled
    LEFT JOIN public.call_agent_schedule a ON a.account_id = p.account_id AND a.user_id = p.user_id
    CROSS JOIN LATERAL (SELECT p_at AT TIME ZONE w.timezone AS local_time) z
  WHERE p.account_id = p_account AND public.account_user_has_permission(p_account, p.user_id, 'calls.control')
    AND (a.pause_until IS NULL OR a.pause_until <= p_at)
    AND (a.available_until > p_at OR (
      EXTRACT(ISODOW FROM z.local_time)::smallint = ANY(COALESCE(a.weekdays, w.weekdays))
      AND z.local_time::time >= COALESCE(a.work_start, w.work_start)
      AND z.local_time::time < COALESCE(a.work_end, w.work_end)
    ))
    AND NOT EXISTS (
      SELECT 1 FROM public.call_sessions s
      WHERE s.account_id = p_account AND s.answered_by = p.user_id
        AND ((s.status = 'claimed' AND s.expires_at > p_at) OR
             (s.status = 'connected' AND
              coalesce(s.last_seen_at, s.connected_at, s.answered_at, s.created_at) > p_at - interval '3 minutes'))
    )
$$;

CREATE FUNCTION public.escalate_whatsapp_call(p_account uuid, p_session uuid)
RETURNS uuid[] LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  s public.call_sessions;
  recipients uuid[];
BEGIN
  SELECT * INTO s FROM public.call_sessions
  WHERE id = p_session AND account_id = p_account AND status = 'ringing'
    AND priority_until <= now() AND escalated_at IS NULL AND expires_at > now()
    AND hangup_started_at IS NULL AND direction = 'USER_INITIATED' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.call_workspace_settings
    WHERE account_id = p_account AND phone_number_id = s.phone_number_id AND distribution_enabled
  ) THEN RETURN NULL; END IF;

  SELECT COALESCE(array_agg(agent_id), '{}'::uuid[]) INTO recipients
  FROM public.call_available_agents(p_account, now()) AS agent_id
  WHERE NOT (agent_id = ANY(s.ring_user_ids));
  UPDATE public.call_sessions SET ring_user_ids = ring_user_ids || recipients, escalated_at = now()
  WHERE id = s.id;
  RETURN recipients;
END
$$;

CREATE INDEX call_sessions_escalation_due ON public.call_sessions(priority_until)
  WHERE status = 'ringing' AND priority_until IS NOT NULL AND escalated_at IS NULL;
CREATE INDEX call_sessions_pending_followup ON public.call_sessions(ended_at)
  WHERE outcome = 'missed' AND followup_started_at IS NULL;
CREATE INDEX call_sessions_participant ON public.call_sessions(account_id, answered_by);

CREATE FUNCTION public.call_working_deadline(p_account uuid, p_user uuid, p_from timestamptz, p_minutes integer)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  slot record;
  left_to_schedule interval := make_interval(mins => p_minutes);
BEGIN
  FOR slot IN
    SELECT greatest(p_from, (d.day::date + COALESCE(a.work_start, w.work_start)) AT TIME ZONE w.timezone) AS starts_at,
           (d.day::date + COALESCE(a.work_end, w.work_end)) AT TIME ZONE w.timezone AS ends_at
    FROM public.call_workspace_settings w
    LEFT JOIN public.call_agent_schedule a ON a.account_id = p_account AND a.user_id = p_user
    CROSS JOIN LATERAL generate_series(
      date_trunc('day', p_from AT TIME ZONE w.timezone),
      date_trunc('day', p_from AT TIME ZONE w.timezone) + interval '45 days',
      interval '1 day'
    ) AS d(day)
    WHERE w.account_id = p_account AND EXTRACT(ISODOW FROM d.day)::smallint = ANY(COALESCE(a.weekdays, w.weekdays))
    ORDER BY d.day
  LOOP
    IF slot.ends_at <= slot.starts_at THEN CONTINUE; END IF;
    IF left_to_schedule <= slot.ends_at - slot.starts_at THEN RETURN slot.starts_at + left_to_schedule; END IF;
    left_to_schedule := left_to_schedule - (slot.ends_at - slot.starts_at);
  END LOOP;
  RETURN p_from + make_interval(mins => p_minutes);
END
$$;

CREATE FUNCTION public.call_next_shift(p_account uuid, p_user uuid)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT min((d.day::date + COALESCE(a.work_start, w.work_start)) AT TIME ZONE w.timezone)
  FROM public.call_workspace_settings w
  LEFT JOIN public.call_agent_schedule a ON a.account_id = p_account AND a.user_id = p_user
  CROSS JOIN LATERAL generate_series(
    date_trunc('day', now() AT TIME ZONE w.timezone),
    date_trunc('day', now() AT TIME ZONE w.timezone) + interval '7 days',
    interval '1 day'
  ) AS d(day)
  WHERE w.account_id = p_account AND EXTRACT(ISODOW FROM d.day)::smallint = ANY(COALESCE(a.weekdays, w.weekdays))
    AND ((d.day::date + COALESCE(a.work_start, w.work_start)) AT TIME ZONE w.timezone) > now()
$$;

ALTER TABLE public.contact_tasks ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE public.contact_tasks DROP CONSTRAINT contact_tasks_created_by_fkey;
ALTER TABLE public.contact_tasks ADD FOREIGN KEY (created_by) REFERENCES auth.users ON DELETE SET NULL;
ALTER TABLE public.contact_tasks ADD COLUMN assigned_user_id uuid REFERENCES auth.users ON DELETE SET NULL,
  ADD COLUMN call_session_id uuid UNIQUE REFERENCES public.call_sessions ON DELETE SET NULL;
DROP POLICY contact_tasks_insert ON public.contact_tasks;
CREATE POLICY contact_tasks_insert ON public.contact_tasks FOR INSERT TO authenticated WITH CHECK (
  public.has_account_permission(account_id, 'conversations.write') AND auth.uid() = created_by
  AND call_session_id IS NULL AND assigned_user_id IS NULL
  AND EXISTS (SELECT 1 FROM public.contacts c WHERE c.id = contact_tasks.contact_id AND c.account_id = contact_tasks.account_id)
  AND (conversation_id IS NULL OR EXISTS (
    SELECT 1 FROM public.conversations c WHERE c.id = contact_tasks.conversation_id
      AND c.account_id = contact_tasks.account_id AND c.contact_id = contact_tasks.contact_id))
);
DROP POLICY contact_tasks_update ON public.contact_tasks;
CREATE POLICY contact_tasks_update ON public.contact_tasks FOR UPDATE TO authenticated USING (
  public.has_account_permission(account_id, 'conversations.write') AND
  (created_by = auth.uid() OR assigned_user_id = auth.uid() OR public.is_account_member(account_id, 'admin')
    OR (call_session_id IS NOT NULL AND assigned_user_id IS NULL))
);
REVOKE UPDATE ON public.contact_tasks FROM authenticated;
GRANT UPDATE (title, notes, due_at, completed_at, notified_at, updated_at) ON public.contact_tasks TO authenticated;

ALTER TABLE public.notifications DROP CONSTRAINT notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned', 'task_due', 'ai_handoff', 'missed_call'));

CREATE FUNCTION public.create_missed_call_task()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  settings public.call_workspace_settings;
  responsible uuid;
BEGIN
  IF NEW.outcome IS DISTINCT FROM 'missed' OR OLD.outcome IS NOT NULL OR NEW.contact_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO settings FROM public.call_workspace_settings
  WHERE account_id = NEW.account_id AND phone_number_id = NEW.phone_number_id AND distribution_enabled;
  IF NOT FOUND THEN RETURN NEW; END IF;

  SELECT c.assigned_agent_id INTO responsible FROM public.conversations c
  WHERE c.id = NEW.conversation_id AND c.account_id = NEW.account_id
    AND public.account_user_has_permission(NEW.account_id, c.assigned_agent_id, 'calls.control');

  INSERT INTO public.contact_tasks
    (account_id, contact_id, conversation_id, assigned_user_id, call_session_id, title, due_at)
  VALUES (NEW.account_id, NEW.contact_id, NEW.conversation_id, responsible, NEW.id,
    'Devolver llamada de WhatsApp', public.call_working_deadline(NEW.account_id, responsible, NEW.ended_at, settings.callback_minutes))
  ON CONFLICT (call_session_id) DO NOTHING;
  IF NOT FOUND THEN RETURN NEW; END IF;

  INSERT INTO public.notifications (account_id, user_id, type, conversation_id, contact_id, title, body)
  SELECT NEW.account_id, p.user_id, 'missed_call', NEW.conversation_id, NEW.contact_id,
    'Llamada de WhatsApp perdida', 'Hay una devolución de llamada pendiente para este contacto.'
  FROM public.profiles p
  WHERE p.account_id = NEW.account_id AND (responsible IS NULL OR p.user_id = responsible)
    AND public.account_user_has_permission(NEW.account_id, p.user_id, 'calls.control');
  RETURN NEW;
END
$$;

CREATE TRIGGER call_session_missed_task AFTER UPDATE OF outcome ON public.call_sessions
FOR EACH ROW EXECUTE FUNCTION public.create_missed_call_task();

DROP POLICY call_sessions_select ON public.call_sessions;
CREATE POLICY call_sessions_select ON public.call_sessions FOR SELECT TO authenticated USING (
  public.has_account_permission(account_id, 'calls.read_team') OR
  (public.has_account_permission(account_id, 'calls.read_own') AND answered_by = auth.uid()) OR
  (public.has_account_permission(account_id, 'calls.control') AND auth.uid() = ANY(ring_user_ids))
);
REVOKE SELECT ON public.call_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, account_id, conversation_id, contact_id, status, direction, ring_user_ids,
  answered_by, answered_at, ended_at, created_at, expires_at, duration_seconds, outcome)
  ON public.call_sessions TO authenticated;
CREATE INDEX call_sessions_unfinished ON public.call_sessions(created_at)
  WHERE outcome IS NULL AND status IN ('claimed', 'connected', 'failed', 'ended', 'rejected');

REVOKE EXECUTE ON FUNCTION public.call_available_agents(uuid,timestamptz),
  public.escalate_whatsapp_call(uuid,uuid), public.call_working_deadline(uuid,uuid,timestamptz,integer),
  public.call_next_shift(uuid,uuid), public.create_missed_call_task() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_available_agents(uuid,timestamptz),
  public.escalate_whatsapp_call(uuid,uuid), public.call_working_deadline(uuid,uuid,timestamptz,integer),
  public.call_next_shift(uuid,uuid) TO service_role;

-- ############################################################
-- ##  066_call_transcripts.sql
-- ############################################################

ALTER TABLE public.call_workspace_settings
  ADD COLUMN transcription_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE public.call_transcription_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts ON DELETE CASCADE,
  granted boolean NOT NULL,
  evidence_source text NOT NULL CHECK (char_length(evidence_source) BETWEEN 1 AND 100),
  evidence_reference text NOT NULL CHECK (char_length(evidence_reference) BETWEEN 1 AND 250),
  purpose text NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 250),
  recorded_by uuid REFERENCES auth.users ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz
);
CREATE INDEX call_transcription_consent_latest
  ON public.call_transcription_consents(account_id, contact_id, recorded_at DESC, id DESC);

CREATE TABLE public.call_transcripts (
  call_session_id uuid PRIMARY KEY REFERENCES public.call_sessions ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  consent_id uuid NOT NULL REFERENCES public.call_transcription_consents ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'processing' CHECK (state IN ('processing','available','partial','unavailable','deleted')),
  transcript_text text,
  summary_text text,
  media_id text,
  media_digest text,
  summary_state text NOT NULL DEFAULT 'idle' CHECK (summary_state IN ('idle','pending','available','failed')),
  received_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX call_transcripts_processing ON public.call_transcripts(next_attempt_at)
 WHERE state = 'processing' OR summary_state = 'pending';

ALTER TABLE public.call_transcription_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_transcripts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_transcription_consents, public.call_transcripts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.call_transcription_consents, public.call_transcripts TO service_role;

-- Deleting a contact removes its calls and their transcripts with it, so it
-- takes the permission to delete transcripts. Jobs without a user, such as
-- closing an account, are not affected.
CREATE FUNCTION public.protect_contact_transcripts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_account_permission(OLD.account_id, 'transcripts.delete')
    AND EXISTS (
      SELECT 1 FROM public.call_sessions s JOIN public.call_transcripts t ON t.call_session_id = s.id
      WHERE s.contact_id = OLD.id AND s.account_id = OLD.account_id AND t.state <> 'deleted' AND t.transcript_text IS NOT NULL
    )
  THEN RAISE EXCEPTION 'This contact has call transcripts you cannot delete' USING ERRCODE = '42501'; END IF;
  RETURN OLD;
END
$$;
REVOKE ALL ON FUNCTION public.protect_contact_transcripts() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER protect_contact_transcripts BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.protect_contact_transcripts();

CREATE FUNCTION public.opt_in_call_transcription(p_account uuid, p_call uuid, p_contact uuid)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE consent public.call_transcription_consents;
BEGIN
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.call_sessions s JOIN public.call_workspace_settings w
      ON w.account_id = s.account_id AND w.phone_number_id = s.phone_number_id
    WHERE s.id = p_call AND s.account_id = p_account AND s.contact_id = p_contact
      AND w.transcription_enabled AND NOT s.transcription_skipped AND s.status = 'claimed'
  ) THEN RETURN NULL; END IF;
  SELECT * INTO consent FROM public.call_transcription_consents
  WHERE account_id = p_account AND contact_id = p_contact
  ORDER BY recorded_at DESC, id DESC LIMIT 1;
  IF consent.granted IS NOT TRUE OR consent.valid_until <= now() THEN RETURN NULL; END IF;
  INSERT INTO public.call_transcripts(call_session_id, account_id, consent_id)
    VALUES (p_call, p_account, consent.id) ON CONFLICT DO NOTHING;
  RETURN consent.purpose;
END
$$;

CREATE FUNCTION public.record_call_transcription_consent(
  p_account uuid, p_contact uuid, p_actor uuid, p_granted boolean,
  p_source text, p_reference text, p_purpose text, p_valid_until timestamptz
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE new_id uuid;
BEGIN
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.call_transcription_consents
    (account_id, contact_id, recorded_by, granted, evidence_source, evidence_reference, purpose, valid_until)
  VALUES (p_account, p_contact, p_actor, p_granted, p_source, p_reference, p_purpose, p_valid_until)
  RETURNING id INTO new_id;

  IF NOT p_granted THEN
    UPDATE public.call_transcripts t SET state = 'unavailable', summary_state = 'idle',
      media_id = NULL, media_digest = NULL
    FROM public.call_sessions s
    -- Also when the call just ended and Meta has not delivered the text yet.
    WHERE s.id = t.call_session_id AND s.account_id = p_account AND s.contact_id = p_contact
      AND t.state = 'processing';
  END IF;
  RETURN new_id;
END
$$;

REVOKE EXECUTE ON FUNCTION public.opt_in_call_transcription(uuid,uuid,uuid),
  public.record_call_transcription_consent(uuid,uuid,uuid,boolean,text,text,text,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.opt_in_call_transcription(uuid,uuid,uuid),
  public.record_call_transcription_consent(uuid,uuid,uuid,boolean,text,text,text,timestamptz)
  TO service_role;

-- ############################################################
-- ##  067_call_access_and_permissions.sql
-- ############################################################

CREATE TABLE public.whatsapp_call_grants (
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  phone_number_id text NOT NULL,
  recipient text NOT NULL,
  provider_message_id text NOT NULL,
  granted boolean NOT NULL,
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (account_id, phone_number_id, recipient)
);
ALTER TABLE public.whatsapp_call_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_call_grants FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_call_grants TO service_role;

CREATE FUNCTION public.record_whatsapp_call_grant(
  p_account uuid, p_line text, p_recipient text, p_message text, p_granted boolean, p_at timestamptz
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.whatsapp_call_grants
    (account_id, phone_number_id, recipient, provider_message_id, granted, occurred_at)
  VALUES (p_account, p_line, p_recipient, p_message, p_granted, p_at)
  ON CONFLICT (account_id, phone_number_id, recipient) DO UPDATE SET
    provider_message_id = excluded.provider_message_id, granted = excluded.granted, occurred_at = excluded.occurred_at
  WHERE excluded.occurred_at > whatsapp_call_grants.occurred_at OR
    (excluded.occurred_at = whatsapp_call_grants.occurred_at AND NOT excluded.granted)
$$;
REVOKE EXECUTE ON FUNCTION public.record_whatsapp_call_grant(uuid,text,text,text,boolean,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_whatsapp_call_grant(uuid,text,text,text,boolean,timestamptz) TO service_role;

-- Access to call entries in the thread follows the same live permissions as
-- call history, including rows sent via Postgres Changes.
CREATE FUNCTION public.can_read_call_message(p_conversation uuid, p_call text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversations c
    LEFT JOIN public.call_sessions s ON s.account_id = c.account_id
      AND s.wa_call_id = p_call AND s.conversation_id = c.id
    WHERE c.id = p_conversation AND (
      public.has_account_permission(c.account_id, 'calls.read_team') OR
      (public.has_account_permission(c.account_id, 'calls.read_own') AND
        (s.answered_by = auth.uid() OR (s.answered_by IS NULL AND s.assigned_at_ring = auth.uid())))
    )
  )
$$;
REVOKE EXECUTE ON FUNCTION public.can_read_call_message(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_call_message(uuid,text) TO authenticated;
CREATE POLICY call_message_read ON public.messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING (content_type <> 'call' OR public.can_read_call_message(conversation_id, message_id));

CREATE OR REPLACE FUNCTION public.process_due_tasks()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account uuid;
  v_count integer := 0;
  v_task record;
BEGIN
  SELECT account_id INTO v_account FROM public.profiles WHERE user_id = v_user;
  IF v_account IS NULL THEN RETURN 0; END IF;

  FOR v_task IN SELECT t.* FROM public.contact_tasks t
    WHERE t.account_id = v_account AND t.due_at <= now()
      AND t.completed_at IS NULL AND t.notified_at IS NULL
      AND (t.created_by = v_user OR t.assigned_user_id = v_user OR
        (t.call_session_id IS NOT NULL AND t.assigned_user_id IS NULL
          AND public.has_account_permission(v_account, 'calls.control')))
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.contact_tasks SET notified_at = now(), updated_at = now() WHERE id = v_task.id;
    INSERT INTO public.notifications
      (account_id, user_id, type, conversation_id, contact_id, actor_user_id, title, body)
    SELECT v_account, p.user_id, 'task_due', v_task.conversation_id, v_task.contact_id,
      v_task.created_by, v_task.title, coalesce(v_task.notes, '')
    FROM public.profiles p WHERE p.account_id = v_account AND (
      p.user_id = coalesce(v_task.assigned_user_id, v_task.created_by) OR
      (v_task.call_session_id IS NOT NULL AND v_task.assigned_user_id IS NULL
        AND public.account_user_has_permission(v_account, p.user_id, 'calls.control'))
    );
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END
$$;

-- ############################################################
-- ##  068_web_push.sql
-- ############################################################

CREATE TABLE public.web_push_subscriptions (
  endpoint text PRIMARY KEY CHECK (length(endpoint) <= 2048),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX web_push_subscriptions_account_user
  ON public.web_push_subscriptions(account_id, user_id);

ALTER TABLE public.web_push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.web_push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.web_push_subscriptions TO service_role;

CREATE FUNCTION public.register_web_push(
  p_account_id uuid, p_user_id uuid, p_endpoint text, p_p256dh text, p_auth text
) RETURNS boolean
LANGUAGE sql
SET search_path = ''
AS $$
  WITH saved AS (
    INSERT INTO public.web_push_subscriptions (account_id, user_id, endpoint, p256dh, auth)
    SELECT p_account_id, p_user_id, p_endpoint, p_p256dh, p_auth
    WHERE EXISTS (SELECT 1 FROM public.profiles WHERE account_id = p_account_id AND user_id = p_user_id)
    ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, updated_at = now()
    WHERE web_push_subscriptions.account_id = EXCLUDED.account_id
      AND web_push_subscriptions.user_id = EXCLUDED.user_id
    RETURNING true
  )
  SELECT EXISTS (SELECT 1 FROM saved);
$$;

REVOKE ALL ON FUNCTION public.register_web_push(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_web_push(uuid, uuid, text, text, text) TO service_role;

CREATE FUNCTION public.web_push_recipients(p_account_id uuid, p_user_ids uuid[], p_kind text)
RETURNS TABLE(endpoint text, p256dh text, auth text)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT s.endpoint, s.p256dh, s.auth FROM public.web_push_subscriptions s
  WHERE s.account_id = p_account_id
    AND (p_user_ids IS NULL OR s.user_id = ANY(p_user_ids))
    AND CASE
      WHEN p_kind = 'call' THEN public.account_user_has_permission(s.account_id, s.user_id, 'calls.control')
      WHEN p_kind IN ('message', 'transfer') THEN public.account_user_has_permission(s.account_id, s.user_id, 'conversations.read')
      ELSE false
    END;
$$;

REVOKE ALL ON FUNCTION public.web_push_recipients(uuid, uuid[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_push_recipients(uuid, uuid[], text) TO service_role;

-- ############################################################
-- ##  069_inbox_snooze.sql
-- ############################################################

ALTER TABLE public.conversations
  ADD COLUMN snoozed_until timestamptz,
  ADD COLUMN last_inbox_sender text CHECK (last_inbox_sender IN ('customer', 'agent', 'bot')),
  ADD COLUMN last_inbox_message_at timestamptz,
  ADD COLUMN last_inbox_message_id uuid;

CREATE INDEX conversations_next_snooze
  ON public.conversations(snoozed_until) WHERE status = 'pending' AND snoozed_until IS NOT NULL;

CREATE FUNCTION public.clear_inactive_conversation_snooze() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status <> 'pending' THEN NEW.snoozed_until := NULL; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER clear_inactive_conversation_snooze
  BEFORE UPDATE OF status, snoozed_until ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.clear_inactive_conversation_snooze();

CREATE FUNCTION public.reopen_due_conversations() RETURNS bigint
LANGUAGE sql SET search_path = '' AS $$
  WITH reopened AS (
    UPDATE public.conversations SET status = 'open', snoozed_until = NULL, updated_at = now()
    WHERE status = 'pending' AND snoozed_until <= now()
    RETURNING id
  ) SELECT count(*) FROM reopened;
$$;

CREATE FUNCTION public.update_inbox_message_direction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.content_type = 'call' OR NEW.sender_type IS NULL THEN RETURN NEW; END IF;
  UPDATE public.conversations
    SET last_inbox_message_at = NEW.created_at, last_inbox_message_id = NEW.id, last_inbox_sender = NEW.sender_type
  WHERE id = NEW.conversation_id AND (last_inbox_message_at IS NULL
    OR (last_inbox_message_at, last_inbox_message_id) < (NEW.created_at, NEW.id));
  RETURN NEW;
END;
$$;

CREATE TRIGGER update_inbox_message_direction
  AFTER INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION public.update_inbox_message_direction();

WITH recent AS (
  SELECT DISTINCT ON (conversation_id) id, conversation_id, created_at, sender_type
  FROM public.messages WHERE content_type <> 'call'
  ORDER BY conversation_id, created_at DESC, id DESC
)
UPDATE public.conversations c
SET last_inbox_message_at = recent.created_at, last_inbox_message_id = recent.id, last_inbox_sender = recent.sender_type
FROM recent WHERE c.id = recent.conversation_id AND (c.last_inbox_message_at IS NULL
  OR (c.last_inbox_message_at, c.last_inbox_message_id) < (recent.created_at, recent.id));

REVOKE ALL ON FUNCTION public.reopen_due_conversations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reopen_due_conversations() TO service_role;
REVOKE ALL ON FUNCTION public.update_inbox_message_direction() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_inactive_conversation_snooze() FROM PUBLIC, anon, authenticated;

-- ############################################################
-- ##  070_tenant_isolation.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 070_tenant_isolation
--
-- Pertenecer a una empresa lo decide la base, no el navegador:
--
--   1. El perfil lo crea `handle_new_user` al dar de alta el usuario.
--      Desde el navegador no se inserta.
--   2. Canjear una invitación no borra una empresa con más miembros.
--   3. El listado de los buckets lo lee quien pertenece a la carpeta. Los
--      buckets siguen siendo públicos por URL: Meta descarga de ahí los
--      adjuntos, y eso no pasa por estas políticas.
--   4. `webhook_token` tiene valor por defecto, así que una empresa nueva
--      puede guardar su primera conexión de WhatsApp.
--
-- No necesita cambios en la aplicación: funciona con la desplegada hoy y
-- con la instalación anterior. Idempotente. Ejecutar en una transacción.
-- ============================================================

-- Casi todas las políticas leen `profiles`: mejor no esperar y repetir.
SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Perfiles
-- ------------------------------------------------------------

DROP POLICY IF EXISTS profiles_insert ON public.profiles;

-- Las funciones de alta, invitación y miembros corren como `postgres` y el
-- servidor como `service_role`; el navegador, como `authenticated`.
CREATE OR REPLACE FUNCTION public.enforce_profile_privilege_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'profiles are created at signup; they cannot be inserted directly'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.account_role IS DISTINCT FROM OLD.account_role
     OR NEW.account_id IS DISTINCT FROM OLD.account_id
  THEN
    RAISE EXCEPTION
      'account_role and account_id cannot be changed directly; use the account member/invitation RPCs'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_profile_privilege_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_profile_privilege_columns ON public.profiles;
CREATE TRIGGER enforce_profile_privilege_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_privilege_columns();

-- ------------------------------------------------------------
-- 2. Invitaciones: el cuerpo de la 019 más la comprobación de compañeros.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID  -- the joined account_id
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  -- Caller’s current account + its owner.
  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id;

  IF v_old_account_id IS NULL THEN
    -- Defensive — every authenticated user has a profile post-017.
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  -- Edge case: the inviter sent themselves a link, or the
  -- caller is somehow already in the inviter’s account.
  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  -- Safety: the caller must be the SOLE OWNER of their current
  -- account (i.e. their fresh personal account from signup or a
  -- prior removal). Any other state means they’re either:
  --   - a member of another shared account (joining a second
  --     would silently orphan their access to the first), or
  --   - the owner of an account with teammates (they’d abandon
  --     their team to join the inviter’s).
  -- Either way, the safe answer is "make a different login".
  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Deleting the old account below also deletes the profiles in it, so it
  -- must have no other members. The row lock makes a teammate who is joining
  -- at this moment wait, so the check cannot miss them.
  PERFORM 1 FROM accounts WHERE id = v_old_account_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id AND user_id <> v_caller_id
  ) THEN
    RAISE EXCEPTION 'Your account has other members; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Belt: even if they own their account, refuse if it has any
  -- domain data — joining would orphan their contacts, deals,
  -- broadcasts, automations, flows, templates, etc.
  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Move the profile first so the cascade-on-delete of the old
  -- account doesn’t try to nuke this user’s profile too.
  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  -- Clean up the orphan personal account. Empty by the checks
  -- above, so this is purely housekeeping — no cascades fire
  -- because no other rows reference it.
  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;

-- ------------------------------------------------------------
-- 3. Listado de archivos por carpeta
--
-- Reemplazar y borrar un archivo exige poder leer su fila; por eso cada
-- bucket conserva una política de lectura.
-- ------------------------------------------------------------

DROP POLICY IF EXISTS "Avatars are publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "Flow media is publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "Chat media is publicly readable" ON storage.objects;

DROP POLICY IF EXISTS "Users can read their own avatar" ON storage.objects;
CREATE POLICY "Users can read their own avatar"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Members can read flow media" ON storage.objects;
CREATE POLICY "Members can read flow media"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      -- Carpetas por usuario, anteriores a la 020.
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can read chat media" ON storage.objects;
CREATE POLICY "Members can read chat media"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

-- ------------------------------------------------------------
-- 4. Token del webhook, con el mismo formato que el relleno de la 044.
-- ------------------------------------------------------------

ALTER TABLE public.whatsapp_config
  ALTER COLUMN webhook_token SET DEFAULT replace(gen_random_uuid()::text, '-', '');

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('070', 'supabase/migrations/070_tenant_isolation.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  071_member_offboarding.sql
-- ############################################################

-- ============================================================
-- 071_member_offboarding
--
-- Dar de baja a un miembro revoca las claves API que creó en la empresa y
-- deja sin asignar sus conversaciones. El resto de la función es el de la
-- 061: devuelve lo mismo y con los mismos códigos de error, así que sirve a
-- la aplicación desplegada antes y después de esta entrega. Idempotente.
--
-- No toca bajas anteriores: revisar las claves de quien ya salió es una
-- decisión de cada empresa.
-- ============================================================

CREATE OR REPLACE FUNCTION public.remove_account_member(
  p_user_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id
  INTO v_caller_account_id
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_account_permission(v_caller_account_id, 'members.manage') THEN
    RAISE EXCEPTION 'Member management is disabled for this role' USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id FOR UPDATE;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.can_manage_account_role(v_caller_account_id, v_target_role) THEN
    RAISE EXCEPTION 'Target role is outside your authority' USING ERRCODE = '42501';
  END IF;

  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  -- Lo que actuaba en nombre de esa persona deja de hacerlo. La clave no se
  -- borra: conserva el registro de quién la creó y cuándo dejó de valer.
  UPDATE api_keys
  SET revoked_at = NOW()
  WHERE account_id = v_caller_account_id
    AND created_by = p_user_id
    AND revoked_at IS NULL;

  -- Sus chats vuelven a la cola sin asignar.
  UPDATE conversations
  SET assigned_agent_id = NULL
  WHERE account_id = v_caller_account_id
    AND assigned_agent_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_account_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_account_member(UUID) TO authenticated;

INSERT INTO public.schema_release (version, bundle)
VALUES ('071', 'supabase/migrations/071_member_offboarding.sql')
ON CONFLICT (version) DO NOTHING;

-- ############################################################
-- ##  072_broadcast_flow_roles.sql
-- ############################################################

BEGIN;
-- 072_broadcast_flow_roles
--
-- La base pide el mismo rol que la API y la interfaz:
--   campañas  admin o propietario.
--   flujos    admin o propietario, y solo a través de la API, que valida el
--             flujo antes de activarlo y escribe con service_role.
-- Leer no cambia: cualquier miembro sigue viendo campañas y flujos.
--
-- Se aplica DESPUÉS de desplegar la interfaz que oculta estas acciones a los
-- demás roles. Se puede ejecutar más de una vez.

SET LOCAL lock_timeout = '3s';

ALTER POLICY broadcasts_insert ON public.broadcasts
  WITH CHECK (public.is_account_member(account_id, 'admin'));
ALTER POLICY broadcasts_update ON public.broadcasts
  USING (public.is_account_member(account_id, 'admin'));
ALTER POLICY broadcasts_delete ON public.broadcasts
  USING (public.is_account_member(account_id, 'admin'));
ALTER POLICY broadcast_recipients_modify ON public.broadcast_recipients
  USING (EXISTS (
    SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND public.is_account_member(b.account_id, 'admin')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND public.is_account_member(b.account_id, 'admin')
  ));

ALTER POLICY flows_insert ON public.flows
  WITH CHECK (public.is_account_member(account_id, 'admin'));
ALTER POLICY flows_update ON public.flows
  USING (public.is_account_member(account_id, 'admin'));
ALTER POLICY flows_delete ON public.flows
  USING (public.is_account_member(account_id, 'admin'));
ALTER POLICY flow_nodes_modify ON public.flow_nodes
  USING (EXISTS (
    SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND public.is_account_member(f.account_id, 'admin')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND public.is_account_member(f.account_id, 'admin')
  ));

-- Igual que las automatizaciones desde la 061.
REVOKE INSERT, UPDATE, DELETE ON public.flows, public.flow_nodes FROM anon, authenticated;

INSERT INTO public.schema_release (version, bundle)
VALUES ('072', 'supabase/migrations/072_broadcast_flow_roles.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  073_tenant_references.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 073_tenant_references
--
-- Una fila y todo lo que referencia pertenecen a la misma empresa:
--
--   1. Referencias: se comprueban al crear la fila o al cambiar la columna.
--      Las filas que ya existen no se revisan ni se bloquean.
--   2. Lectura retirada: cinco tablas más respetan los permisos por empresa.
--   3. `members.manage` y `contacts.export` los delega solo el propietario.
--   4. Archivos: los adjuntos de la empresa los escribe quien puede operar
--      (agente o superior) y el listado de logotipos lo lee su empresa. Las
--      URL públicas no pasan por estas políticas.
--
-- Va antes del despliegue: funciona con la aplicación desplegada hoy y con la
-- instalación anterior. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';
-- En el mismo orden que al guardar un mensaje: con tráfico, el orden contrario
-- puede cancelar ese guardado.
LOCK TABLE public.messages, public.conversations IN SHARE ROW EXCLUSIVE MODE;

-- ------------------------------------------------------------
-- 1. Referencias
-- ------------------------------------------------------------

-- Empresa de una fila referenciada; NULL si no existe. `user` busca por
-- usuario y `profile` por perfil.
CREATE OR REPLACE FUNCTION public.reference_account(p_kind text, p_id uuid)
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  CASE p_kind
    WHEN 'user' THEN RETURN (SELECT account_id FROM public.profiles WHERE user_id = p_id);
    WHEN 'profile' THEN RETURN (SELECT account_id FROM public.profiles WHERE id = p_id);
    WHEN 'contact' THEN RETURN (SELECT account_id FROM public.contacts WHERE id = p_id);
    WHEN 'conversation' THEN RETURN (SELECT account_id FROM public.conversations WHERE id = p_id);
    WHEN 'message' THEN RETURN (
      SELECT c.account_id FROM public.messages m
      JOIN public.conversations c ON c.id = m.conversation_id WHERE m.id = p_id);
    WHEN 'tag' THEN RETURN (SELECT account_id FROM public.tags WHERE id = p_id);
    WHEN 'custom_field' THEN RETURN (SELECT account_id FROM public.custom_fields WHERE id = p_id);
    WHEN 'pipeline' THEN RETURN (SELECT account_id FROM public.pipelines WHERE id = p_id);
    WHEN 'stage' THEN RETURN (
      SELECT p.account_id FROM public.pipeline_stages s
      JOIN public.pipelines p ON p.id = s.pipeline_id WHERE s.id = p_id);
    WHEN 'broadcast' THEN RETURN (SELECT account_id FROM public.broadcasts WHERE id = p_id);
    WHEN 'ad_account' THEN RETURN (SELECT account_id FROM public.ad_accounts WHERE id = p_id);
    WHEN 'ad_campaign' THEN RETURN (SELECT account_id FROM public.ad_campaigns WHERE id = p_id);
    WHEN 'document' THEN RETURN (SELECT account_id FROM public.ai_knowledge_documents WHERE id = p_id);
  END CASE;
END;
$$;
REVOKE ALL ON FUNCTION public.reference_account(text, uuid) FROM PUBLIC, anon, authenticated;

-- Argumentos: primero la columna que da la empresa de la fila (`account_id`, o
-- `columna:tipo` si la hereda de un padre) y después cada referencia.
CREATE OR REPLACE FUNCTION public.enforce_same_account()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := to_jsonb(OLD);
  v_owner text[] := string_to_array(TG_ARGV[0], ':');
  v_account uuid;
  v_ref text[];
  v_id uuid;
BEGIN
  FOR i IN 1 .. TG_NARGS - 1 LOOP
    v_ref := string_to_array(TG_ARGV[i], ':');
    v_id := v_new ->> v_ref[1];
    CONTINUE WHEN v_id IS NULL;
    -- Lo que no cambia no se revisa: una fila antigua se puede seguir editando.
    CONTINUE WHEN TG_OP = 'UPDATE'
      AND v_new -> v_ref[1] = v_old -> v_ref[1]
      AND v_new -> v_owner[1] = v_old -> v_owner[1];

    IF v_account IS NULL THEN
      v_account := v_new ->> v_owner[1];
      IF v_owner[2] IS NOT NULL THEN
        v_account := public.reference_account(v_owner[2], v_account);
      END IF;
    END IF;
    CONTINUE WHEN public.reference_account(v_ref[2], v_id) = v_account;

    -- Un flujo o una automatización puede conservar como responsable a quien ya
    -- salió. El servidor sigue y la fila queda sin asignar, como en una baja.
    IF v_ref[2] IN ('user', 'profile') AND auth.uid() IS NULL THEN
      NEW := jsonb_populate_record(NEW, jsonb_build_object(v_ref[1], NULL));
      CONTINUE;
    END IF;

    -- El mismo error que si no existiera: no dice si es de otra empresa.
    RAISE EXCEPTION '%.% does not reference a row of this account', TG_TABLE_NAME, v_ref[1]
      USING ERRCODE = 'foreign_key_violation';
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_same_account() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('conversations', 'account_id', ARRAY['contact_id:contact', 'assigned_agent_id:user']),
    ('messages', 'conversation_id:conversation', ARRAY['reply_to_message_id:message']),
    ('message_reactions', 'message_id:message', ARRAY['conversation_id:conversation']),
    ('contact_notes', 'account_id', ARRAY['contact_id:contact']),
    ('contact_tags', 'contact_id:contact', ARRAY['tag_id:tag']),
    ('contact_custom_values', 'contact_id:contact', ARRAY['custom_field_id:custom_field']),
    ('deals', 'account_id', ARRAY['contact_id:contact', 'conversation_id:conversation',
      'pipeline_id:pipeline', 'stage_id:stage', 'assigned_to:profile']),
    ('broadcast_recipients', 'broadcast_id:broadcast', ARRAY['contact_id:contact']),
    ('ad_campaigns', 'account_id', ARRAY['ad_account_id:ad_account']),
    ('ad_metrics_daily', 'account_id', ARRAY['campaign_id:ad_campaign']),
    ('tracked_links', 'account_id', ARRAY['campaign_id:ad_campaign']),
    ('ai_knowledge_chunks', 'account_id', ARRAY['document_id:document'])
  ) AS items(tablename, owner_column, refs)
  LOOP
    -- OR REPLACE no bloquea las lecturas, a diferencia de DROP TRIGGER.
    EXECUTE format(
      'CREATE OR REPLACE TRIGGER enforce_same_account BEFORE INSERT OR UPDATE OF %s ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.enforce_same_account(%s)',
      (SELECT string_agg(quote_ident(split_part(c, ':', 1)), ', ') FROM unnest(item.owner_column || item.refs) c),
      item.tablename,
      (SELECT string_agg(quote_literal(c), ', ') FROM unnest(item.owner_column || item.refs) c));
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 2. Lectura retirada: la misma capa restrictiva de la 061.
-- ------------------------------------------------------------

DO $$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('attribution_events', 'account_id', 'contacts.read'),
    ('broadcast_recipients', '(SELECT account_id FROM public.broadcasts WHERE id = broadcast_recipients.broadcast_id)', 'contacts.read'),
    ('automation_logs', 'account_id', 'conversations.read'),
    ('ai_usage_log', 'account_id', 'reports.read'),
    ('member_presence', 'account_id', 'members.read')
  ) AS items(tablename, account_expression, permission)
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS workspace_read ON public.%I', item.tablename);
    EXECUTE format(
      'CREATE POLICY workspace_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated
         USING ((%s) = (SELECT public.permitted_account(%L)))',
      item.tablename, item.account_expression, item.permission);
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 3. Permisos que por defecto son del propietario: los delega él.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_workspace_permission_settings(target_account_id uuid)
RETURNS TABLE (
  permission text, role public.account_role_enum, default_allowed boolean,
  override_allowed boolean, configurable boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT rule.permission, roles.role,
    public.account_role_rank(roles.role) >= public.account_role_rank(rule.default_min_role),
    overrides.allowed,
    public.account_role_rank(roles.role) >= public.account_role_rank(rule.grant_min_role)
      AND (rule.default_min_role <> 'owner' OR public.is_account_member(target_account_id, 'owner'))
  FROM public.workspace_permission_rules rule
  CROSS JOIN unnest(enum_range(NULL::public.account_role_enum)) roles(role)
  LEFT JOIN public.workspace_role_permissions overrides
    ON overrides.account_id = target_account_id
    AND overrides.role = roles.role AND overrides.permission = rule.permission
  WHERE roles.role <> 'owner' AND public.is_account_member(target_account_id, 'admin');
$$;

CREATE OR REPLACE FUNCTION public.set_workspace_role_permission(
  target_account_id uuid, target_role public.account_role_enum, target_permission text, target_allowed boolean
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_account_member(target_account_id, 'admin') THEN
    RAISE EXCEPTION 'Permission settings require an administrator' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.workspace_permission_rules rule
    WHERE rule.permission = target_permission
      AND target_role <> 'owner'
      AND public.account_role_rank(target_role) >= public.account_role_rank(rule.grant_min_role)
  ) THEN
    RAISE EXCEPTION 'Invalid permission for the selected role' USING ERRCODE = '22023';
  END IF;
  IF NOT public.is_account_member(target_account_id, 'owner') AND EXISTS (
    SELECT 1 FROM public.workspace_permission_rules rule
    WHERE rule.permission = target_permission AND rule.default_min_role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Only the owner can delegate this permission' USING ERRCODE = '42501';
  END IF;
  IF target_allowed IS NULL THEN
    DELETE FROM public.workspace_role_permissions
    WHERE account_id = target_account_id AND role = target_role AND permission = target_permission;
  ELSE
    INSERT INTO public.workspace_role_permissions (account_id, role, permission, allowed, updated_by)
      VALUES (target_account_id, target_role, target_permission, target_allowed, auth.uid())
      ON CONFLICT (account_id, role, permission) DO UPDATE
      SET allowed = EXCLUDED.allowed, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.get_workspace_permission_settings(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_workspace_permission_settings(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.set_workspace_role_permission(uuid, public.account_role_enum, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_workspace_role_permission(uuid, public.account_role_enum, text, boolean)
  TO authenticated;

-- ------------------------------------------------------------
-- 4. Archivos
-- ------------------------------------------------------------

DROP POLICY IF EXISTS "Members can upload chat media" ON storage.objects;
CREATE POLICY "Members can upload chat media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can update chat media" ON storage.objects;
CREATE POLICY "Members can update chat media"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can delete chat media" ON storage.objects;
CREATE POLICY "Members can delete chat media"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

-- `flow-media` conserva las carpetas por usuario anteriores a la 020.
DROP POLICY IF EXISTS "Members can upload flow media" ON storage.objects;
CREATE POLICY "Members can upload flow media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can update flow media" ON storage.objects;
CREATE POLICY "Members can update flow media"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can delete flow media" ON storage.objects;
CREATE POLICY "Members can delete flow media"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Brand assets are publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "Members can read brand assets" ON storage.objects;
CREATE POLICY "Members can read brand assets"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('073', 'supabase/migrations/073_tenant_references.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  074_server_only_writes.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 074_server_only_writes
--
-- Los mensajes y la conexión de WhatsApp los escribe solo el servidor, que
-- comprueba el rol, verifica con Meta y fija el autor. La lectura no cambia.
--
-- DESPUÉS de desplegar la versión que escribe desde el servidor y con la
-- instalación anterior apagada: las versiones previas envían el mensaje a Meta
-- y no podrían guardarlo. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

REVOKE INSERT, UPDATE, DELETE ON public.messages, public.whatsapp_config
  FROM PUBLIC, anon, authenticated;

-- Puente para la instalación anterior (docs/deploy/wacrm-next-3-compat-open.sql).
-- Daba lectura de tabla entera; al retirarlo quedan las columnas que cada
-- migración concedió, sean las que sean. Sin puente, esto no hace nada.
DROP POLICY IF EXISTS whatsapp_config_select_compat ON public.whatsapp_config;

DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT c.oid::regclass AS tabla, c.relname, (
      SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum)
      FROM pg_attribute a, aclexplode(a.attacl) g
      WHERE a.attrelid = c.oid AND NOT a.attisdropped
        AND g.grantee = 'authenticated'::regrole AND g.privilege_type = 'SELECT'
    ) AS columnas
    FROM pg_class c
    WHERE c.oid IN ('public.ai_configs'::regclass, 'public.ad_accounts'::regclass, 'public.call_sessions'::regclass)
      AND has_table_privilege('authenticated', c.oid, 'SELECT')
  LOOP
    EXECUTE format('REVOKE SELECT ON %s FROM PUBLIC, anon, authenticated', item.tabla);
    IF item.relname = 'ai_configs' THEN
      REVOKE INSERT, UPDATE, DELETE ON public.ai_configs FROM PUBLIC, anon, authenticated;
    END IF;
    IF item.columnas IS NOT NULL THEN
      EXECUTE format('GRANT SELECT (%s) ON %s TO authenticated', item.columnas, item.tabla);
    END IF;
  END LOOP;
END;
$$;

INSERT INTO public.schema_release (version, bundle)
VALUES ('074', 'supabase/migrations/074_server_only_writes.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  075_inbound_integrity.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 075_inbound_integrity
--
-- Lo que WhatsApp avisa queda guardado una vez y en orden:
--
--   1. El estado de un mensaje solo avanza, dentro de su empresa, y un
--      fallo conserva el motivo que da Meta.
--   2. Un estado que llega antes que su mensaje espera en
--      `pending_message_statuses` y se aplica al guardarlo.
--   3. Guardar un mensaje del cliente, actualizar su chat y decidir si es
--      el primero es una sola operación.
--
-- Se aplica ANTES de desplegar. Solo añade: la aplicación anterior sigue
-- escribiendo como hasta ahora. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Motivo del fallo. En campañas va a `error_message`, que ya existe.
-- ------------------------------------------------------------

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS error_code integer,
  ADD COLUMN IF NOT EXISTS error_title text,
  ADD COLUMN IF NOT EXISTS error_details text;

COMMENT ON COLUMN public.messages.error_code IS
  'Código de Meta cuando status = failed (075).';

-- ------------------------------------------------------------
-- 2. Escala de estados, común a mensajes y destinatarios de campaña.
--    Solo falla lo que aún no se entregó, y un fallo es definitivo.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.message_status_advances(p_from text, p_to text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_from = 'failed' THEN false
    WHEN p_to = 'failed' THEN p_from IN ('pending', 'sending', 'sent')
    ELSE coalesce(
      array_position(ARRAY['sent', 'delivered', 'read', 'replied'], p_to)
        > coalesce(array_position(ARRAY['sent', 'delivered', 'read', 'replied'], p_from), 0),
      false)
  END;
$$;

-- ------------------------------------------------------------
-- 3. Estados que llegan antes que su mensaje
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.pending_message_statuses (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  wamid text NOT NULL,
  status text NOT NULL,
  status_at timestamptz NOT NULL,
  error_code integer,
  error_title text,
  error_details text,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, wamid)
);

COMMENT ON TABLE public.pending_message_statuses IS
  'Estados de WhatsApp cuyo mensaje aún no está guardado. Se consumen al guardarlo y caducan al día (075).';

CREATE INDEX IF NOT EXISTS pending_message_statuses_received
  ON public.pending_message_statuses (account_id, received_at);

ALTER TABLE public.pending_message_statuses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pending_message_statuses FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pending_message_statuses TO service_role;

-- Quien aplica un estado y quien guarda el mensaje toman el mismo cerrojo:
-- el segundo siempre ve lo que hizo el primero.
CREATE OR REPLACE FUNCTION public.lock_message_status(p_account uuid, p_wamid text)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  SELECT pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_account::text || ':' || p_wamid, 75));
$$;

CREATE OR REPLACE FUNCTION public.message_failure_text(p_code integer, p_title text, p_details text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT nullif(concat_ws(': ',
    nullif(concat_ws(' ', '[' || p_code || ']', p_title), ''), p_details), '');
$$;

-- Devuelve las conversaciones cuyo mensaje ha quedado en `p_status`.
CREATE OR REPLACE FUNCTION public.apply_message_status(
  p_account uuid,
  p_wamid text,
  p_status text,
  p_at timestamptz DEFAULT now(),
  p_error_code integer DEFAULT NULL,
  p_error_title text DEFAULT NULL,
  p_error_details text DEFAULT NULL
) RETURNS SETOF uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_failed boolean := p_status = 'failed';
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('sent', 'delivered', 'read', 'failed') THEN
    RETURN;
  END IF;
  PERFORM public.lock_message_status(p_account, p_wamid);

  -- `message_id` no es único: cada número tiene los suyos (009).
  UPDATE public.messages m
    SET status = p_status,
        error_code = CASE WHEN v_failed THEN p_error_code ELSE m.error_code END,
        error_title = CASE WHEN v_failed THEN p_error_title ELSE m.error_title END,
        error_details = CASE WHEN v_failed THEN p_error_details ELSE m.error_details END
    FROM public.conversations c
    WHERE m.message_id = p_wamid AND m.sender_type <> 'customer'
      AND c.id = m.conversation_id AND c.account_id = p_account
      AND public.message_status_advances(m.status, p_status);

  UPDATE public.broadcast_recipients r
    SET status = p_status,
        sent_at = CASE WHEN p_status = 'sent' THEN p_at ELSE r.sent_at END,
        delivered_at = CASE WHEN p_status = 'delivered' THEN p_at ELSE r.delivered_at END,
        read_at = CASE WHEN p_status = 'read' THEN p_at ELSE r.read_at END,
        error_message = CASE WHEN v_failed
          THEN coalesce(public.message_failure_text(p_error_code, p_error_title, p_error_details), r.error_message)
          ELSE r.error_message END
    FROM public.broadcasts b
    WHERE r.whatsapp_message_id = p_wamid
      AND b.id = r.broadcast_id AND b.account_id = p_account
      AND public.message_status_advances(r.status, p_status);

  IF NOT EXISTS (
    SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.message_id = p_wamid AND c.account_id = p_account
  ) AND NOT EXISTS (
    SELECT 1 FROM public.broadcast_recipients r JOIN public.broadcasts b ON b.id = r.broadcast_id
    WHERE r.whatsapp_message_id = p_wamid AND b.account_id = p_account
  ) THEN
    INSERT INTO public.pending_message_statuses AS p
      (account_id, wamid, status, status_at, error_code, error_title, error_details)
    VALUES (p_account, p_wamid, p_status, coalesce(p_at, now()), p_error_code, p_error_title, p_error_details)
    ON CONFLICT (account_id, wamid) DO UPDATE
      SET status = EXCLUDED.status, status_at = EXCLUDED.status_at, error_code = EXCLUDED.error_code,
          error_title = EXCLUDED.error_title, error_details = EXCLUDED.error_details, received_at = now()
      WHERE public.message_status_advances(p.status, EXCLUDED.status);

    -- Mensajes que esta empresa envió desde otra herramienta: nunca se guardan.
    DELETE FROM public.pending_message_statuses p
      USING (
        SELECT account_id, wamid FROM public.pending_message_statuses
        WHERE account_id = p_account AND received_at < now() - interval '1 day'
        ORDER BY received_at LIMIT 100 FOR UPDATE SKIP LOCKED
      ) expired
      WHERE p.account_id = expired.account_id AND p.wamid = expired.wamid;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT m.conversation_id FROM public.messages m
    JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.message_id = p_wamid AND m.sender_type <> 'customer'
      AND c.account_id = p_account AND m.status = p_status;
END;
$$;

-- SECURITY DEFINER: quien guarda el mensaje puede ser el navegador de un
-- miembro, que no lee la tabla de estados en espera.
CREATE OR REPLACE FUNCTION public.apply_pending_message_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid;
  v_pending public.pending_message_statuses%ROWTYPE;
BEGIN
  IF NEW.message_id IS NULL OR NEW.sender_type = 'customer' OR NEW.content_type = 'call' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.message_id IS NOT DISTINCT FROM OLD.message_id THEN
    RETURN NEW;
  END IF;

  SELECT account_id INTO v_account FROM public.conversations WHERE id = NEW.conversation_id;
  IF v_account IS NULL THEN RETURN NEW; END IF;

  PERFORM public.lock_message_status(v_account, NEW.message_id);
  DELETE FROM public.pending_message_statuses
    WHERE account_id = v_account AND wamid = NEW.message_id
    RETURNING * INTO v_pending;
  IF FOUND AND public.message_status_advances(NEW.status, v_pending.status) THEN
    NEW.status := v_pending.status;
    NEW.error_code := v_pending.error_code;
    NEW.error_title := v_pending.error_title;
    NEW.error_details := v_pending.error_details;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_pending_recipient_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid;
  v_pending public.pending_message_statuses%ROWTYPE;
BEGIN
  IF NEW.whatsapp_message_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.whatsapp_message_id IS NOT DISTINCT FROM OLD.whatsapp_message_id THEN
    RETURN NEW;
  END IF;

  SELECT account_id INTO v_account FROM public.broadcasts WHERE id = NEW.broadcast_id;
  IF v_account IS NULL THEN RETURN NEW; END IF;

  PERFORM public.lock_message_status(v_account, NEW.whatsapp_message_id);
  DELETE FROM public.pending_message_statuses
    WHERE account_id = v_account AND wamid = NEW.whatsapp_message_id
    RETURNING * INTO v_pending;
  IF FOUND AND public.message_status_advances(NEW.status, v_pending.status) THEN
    NEW.status := v_pending.status;
    CASE v_pending.status
      WHEN 'delivered' THEN NEW.delivered_at := v_pending.status_at;
      WHEN 'read' THEN NEW.read_at := v_pending.status_at;
      WHEN 'failed' THEN NEW.error_message := coalesce(public.message_failure_text(
        v_pending.error_code, v_pending.error_title, v_pending.error_details), NEW.error_message);
      ELSE NULL;
    END CASE;
  END IF;
  RETURN NEW;
END;
$$;

-- El nombre importa: corre antes que `prepare_inbox_message`, que bloquea la
-- conversación, para que todos tomen los cerrojos en el mismo orden.
DROP TRIGGER IF EXISTS apply_pending_message_status ON public.messages;
CREATE TRIGGER apply_pending_message_status
  BEFORE INSERT OR UPDATE OF message_id ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.apply_pending_message_status();

DROP TRIGGER IF EXISTS apply_pending_recipient_status ON public.broadcast_recipients;
CREATE TRIGGER apply_pending_recipient_status
  BEFORE INSERT OR UPDATE OF whatsapp_message_id ON public.broadcast_recipients
  FOR EACH ROW EXECUTE FUNCTION public.apply_pending_recipient_status();

-- ------------------------------------------------------------
-- 4. Guardar un mensaje del cliente
-- ------------------------------------------------------------

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS first_inbound_at timestamptz;

-- Sin relleno masivo: actualizar todas las conversaciones cambiaría su
-- `updated_at` y avisaría a todas las bandejas abiertas.
COMMENT ON COLUMN public.conversations.first_inbound_at IS
  'Primer mensaje del cliente. Se completa con el primero que llega desde la 075; NULL no significa que nunca escribiera.';

-- Devuelve si es el primer mensaje del cliente en esta conversación. Una
-- entrega repetida falla con 23505, como hace `prepare_inbox_message`.
CREATE OR REPLACE FUNCTION public.record_inbound_message(
  p_account uuid,
  p_conversation uuid,
  p_wamid text,
  p_at timestamptz,
  p_content_type text,
  p_content_text text,
  p_preview text,
  p_media_url text DEFAULT NULL,
  p_reply_to uuid DEFAULT NULL,
  p_interactive_reply_id text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_first boolean;
BEGIN
  SELECT c.first_inbound_at IS NULL INTO v_first
    FROM public.conversations c
    WHERE c.id = p_conversation AND c.account_id = p_account
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversation not found' USING ERRCODE = 'P0002';
  END IF;
  v_first := v_first AND NOT EXISTS (
    SELECT 1 FROM public.messages m WHERE m.conversation_id = p_conversation AND m.sender_type = 'customer');

  INSERT INTO public.messages (conversation_id, sender_type, content_type, content_text, media_url,
    message_id, status, created_at, reply_to_message_id, interactive_reply_id)
  VALUES (p_conversation, 'customer', p_content_type, p_content_text, p_media_url,
    p_wamid, 'delivered', p_at, p_reply_to, p_interactive_reply_id);

  UPDATE public.conversations c
    SET last_message_text = p_preview,
        last_message_at = now(),
        updated_at = now(),
        first_inbound_at = coalesce(c.first_inbound_at, (
          SELECT min(m.created_at) FROM public.messages m
          WHERE m.conversation_id = p_conversation AND m.sender_type = 'customer'))
    WHERE c.id = p_conversation;

  -- Quien vuelve a escribir termina el aplazamiento: el equipo lo esperaba.
  -- Los demás chats pendientes o cerrados conservan su estado.
  UPDATE public.conversations
    SET status = 'open', snoozed_until = NULL
    WHERE id = p_conversation AND status = 'pending' AND snoozed_until IS NOT NULL;

  RETURN v_first;
END;
$$;

-- ------------------------------------------------------------
-- 5. Solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.message_status_advances(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lock_message_status(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.message_failure_text(integer, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_message_status(uuid, text, text, timestamptz, integer, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_pending_message_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_pending_recipient_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_inbound_message(uuid, uuid, text, timestamptz, text, text, text, text, uuid, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.message_status_advances(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lock_message_status(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.message_failure_text(integer, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_message_status(uuid, text, text, timestamptz, integer, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_inbound_message(uuid, uuid, text, timestamptz, text, text, text, text, uuid, text) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('075', 'supabase/migrations/075_inbound_integrity.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  076_predictable_ai.sql
-- ############################################################

BEGIN;
-- 076_predictable_ai
--
-- La IA dice por qué contesta o calla, y calla cuando debe:
--   1. `ai_reply_dispatches` guarda resultado, motivo y código de error de cada
--      mensaje entrante, también de los que no llegan a generar nada.
--   2. `reserve_ai_reply` no envía si una persona ya contestó.
--   3. `transfer_ai_request` pasa el chat a una persona en un solo paso, sea
--      cual sea el orden en que se procesen los mensajes.
--   4. Un fallo técnico pausa 15 minutos, no hasta el día siguiente.
--   5. `transfer_flow_conversation`: la transferencia de un flujo también pausa
--      la IA y avisa al equipo.
--   6. La base de conocimiento encuentra palabras sin tilde y en singular, se
--      reindexa en una transacción y reintenta los vectores que faltan.
--   7. Retirar la autorización cancela los resúmenes de llamada pendientes.
--   8. Los resúmenes amplían la nota anterior y se reparten entre empresas.
--
-- Va ANTES de desplegar. Ninguna función cambia de firma: la aplicación
-- anterior sigue funcionando. Se puede ejecutar más de una vez.
--
-- Por qué calló la IA, por empresa, en los últimos 7 días:
--   SELECT account_id, outcome, reason, error_code, count(*)
--   FROM public.ai_reply_dispatches
--   WHERE created_at > now() - interval ’7 days’
--   GROUP BY 1, 2, 3, 4 ORDER BY 1, 5 DESC;
-- `outcome` nulo: empezó y no terminó (el proceso se detuvo a medias).

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Resultado de cada mensaje
-- ------------------------------------------------------------
ALTER TABLE public.ai_reply_dispatches
  ADD COLUMN IF NOT EXISTS outcome text CHECK (outcome ~ '^[a-z_]{1,40}$'),
  ADD COLUMN IF NOT EXISTS reason text CHECK (reason ~ '^[a-z_]{1,40}$'),
  ADD COLUMN IF NOT EXISTS error_code text CHECK (char_length(error_code) <= 60),
  ADD COLUMN IF NOT EXISTS claimed boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS created_at timestamptz,
  ADD COLUMN IF NOT EXISTS finished_at timestamptz;
UPDATE public.ai_reply_dispatches SET created_at = activity_at WHERE created_at IS NULL;
ALTER TABLE public.ai_reply_dispatches
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN created_at SET NOT NULL;

COMMENT ON COLUMN public.ai_reply_dispatches.outcome IS
  'replied, transferred, failed, ai_off, automation_active, attachment_unsupported, assigned, paused, human_replied, superseded, outdated, too_old, reply_limit, rate_limited, empty_context, contact_unavailable';
COMMENT ON COLUMN public.ai_reply_dispatches.claimed IS
  'false: se descartó antes de empezar; el mismo mensaje todavía podría atenderse';

CREATE INDEX IF NOT EXISTS ai_reply_dispatches_account_created
  ON public.ai_reply_dispatches(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_reply_dispatches_conversation_created
  ON public.ai_reply_dispatches(conversation_id, created_at DESC);

-- Anota un mensaje que no llegó a empezar. Nunca pisa uno en curso o terminado.
CREATE OR REPLACE FUNCTION public.record_ai_reply_skip(
  p_account uuid, p_conversation uuid, p_kind text, p_source text,
  p_activity timestamptz, p_outcome text, p_reason text DEFAULT NULL, p_error_code text DEFAULT NULL
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.ai_reply_dispatches AS d
    (account_id, conversation_id, source_kind, source_id, activity_at, claimed, outcome, reason, error_code, finished_at)
  SELECT c.account_id, c.id, p_kind, p_source, least(p_activity, now()), false, p_outcome, p_reason, p_error_code, now()
  FROM public.conversations c WHERE c.id = p_conversation AND c.account_id = p_account
  ON CONFLICT (account_id, conversation_id, source_kind, source_id) DO UPDATE
    SET outcome = excluded.outcome, reason = excluded.reason, error_code = excluded.error_code,
        finished_at = excluded.finished_at
    WHERE NOT d.claimed;
$$;

-- ------------------------------------------------------------
-- 2 y 4. Empezar y reservar
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.begin_ai_reply(
  p_account uuid, p_conversation uuid, p_contact uuid, p_kind text,
  p_source text, p_activity timestamptz
) RETURNS TABLE(dispatch_id uuid, decision text, reply_count integer)
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  cfg public.ai_configs%ROWTYPE;
  job_id uuid;
  renew boolean;
  activity timestamptz := least(p_activity, now());
  skip text;
BEGIN
  SELECT * INTO c FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account AND contact_id = p_contact FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO cfg FROM public.ai_configs
    WHERE account_id = p_account AND is_active AND auto_reply_enabled;
  skip := CASE
    WHEN cfg.account_id IS NULL THEN 'ai_off'
    WHEN c.assigned_agent_id IS NOT NULL THEN 'assigned'
    WHEN NOT EXISTS (SELECT 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account)
      THEN 'contact_unavailable'
    WHEN c.ai_last_inbound_at > activity THEN 'outdated'
    WHEN activity < now() - interval '24 hours' THEN 'too_old'
  END;
  IF skip IS NOT NULL THEN
    PERFORM public.record_ai_reply_skip(p_account, p_conversation, p_kind, p_source, activity, skip);
    RETURN;
  END IF;
  renew := c.ai_last_inbound_at IS NOT NULL
    AND c.ai_last_inbound_at <= activity - make_interval(hours => cfg.auto_reply_reset_hours);

  -- A pause without a recorded reason is protected too.
  IF c.ai_autoreply_disabled AND (
    c.ai_pause_reason = 'commercial_closed'
    OR (c.ai_pause_reason = 'inactive' AND (p_kind = 'missed_call' OR cfg.auto_reply_resume_idle))
    OR (c.ai_pause_reason = 'reply_limit' AND (renew OR cfg.auto_reply_unlimited))
    -- El proveedor suele volver en minutos. El mismo plazo está en src/lib/ai/status.ts.
    OR (c.ai_pause_reason = 'technical' AND cfg.auto_reply_resume_idle
        AND (renew OR c.ai_paused_at <= now() - interval '15 minutes'))
  ) IS NOT TRUE THEN
    -- Trickle traffic during a quota pause restarts the inactivity timer.
    IF c.ai_pause_reason = 'reply_limit' THEN
      UPDATE public.conversations SET ai_last_inbound_at = activity WHERE id = c.id;
    END IF;
    PERFORM public.record_ai_reply_skip(p_account, p_conversation, p_kind, p_source, activity,
      'paused', coalesce(c.ai_pause_reason, 'legacy'));
    RETURN;
  END IF;

  INSERT INTO public.ai_reply_dispatches AS d (account_id, conversation_id, source_kind, source_id, activity_at)
    VALUES (p_account, p_conversation, p_kind, p_source, activity)
    ON CONFLICT (account_id, conversation_id, source_kind, source_id) DO UPDATE
      SET claimed = true, activity_at = excluded.activity_at, created_at = now(),
          outcome = NULL, reason = NULL, error_code = NULL, finished_at = NULL
      WHERE NOT d.claimed
    RETURNING d.id INTO job_id;
  IF job_id IS NULL THEN RETURN; END IF;
  IF renew THEN c.ai_reply_count := 0; END IF;

  UPDATE public.conversations SET
    ai_dispatch_id = job_id,
    ai_last_inbound_at = activity,
    ai_reply_count = c.ai_reply_count,
    ai_autoreply_disabled = false,
    ai_pause_reason = NULL,
    ai_handoff_summary = CASE WHEN c.ai_autoreply_disabled THEN NULL ELSE c.ai_handoff_summary END,
    status = CASE WHEN c.status = 'closed' THEN 'open' ELSE c.status END
    WHERE id = c.id;

  RETURN QUERY SELECT job_id,
    CASE WHEN NOT cfg.auto_reply_unlimited AND c.ai_reply_count >= cfg.auto_reply_max_per_conversation
      THEN 'limit' ELSE 'reply' END,
    c.ai_reply_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_ai_reply(
  p_account uuid, p_conversation uuid, p_dispatch uuid, p_transfer boolean
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  cfg public.ai_configs%ROWTYPE;
  denied text;
BEGIN
  SELECT * INTO c FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO cfg FROM public.ai_configs WHERE account_id = p_account AND is_active AND auto_reply_enabled;
  denied := CASE
    WHEN c.assigned_agent_id IS NOT NULL THEN 'assigned'
    WHEN c.ai_autoreply_disabled THEN 'paused'
    -- La hora de Meta viene en segundos: un mensaje del equipo cuenta desde el
    -- segundo siguiente al del cliente, o desde que empezó esta respuesta. Los
    -- envíos de la API pública no llevan autor y no cuentan como persona. Sin
    -- turno asignado, alguien lo retiró: está contestando ahora mismo.
    WHEN c.ai_dispatch_id IS NULL OR EXISTS (
      SELECT 1 FROM public.ai_reply_dispatches d
      JOIN public.messages m ON m.conversation_id = d.conversation_id
      WHERE d.id = p_dispatch AND d.conversation_id = c.id
        AND m.sender_type = 'agent' AND m.sender_id IS NOT NULL AND m.status <> 'failed'
        AND m.created_at >= least(d.created_at, d.activity_at + interval '1 second')
    ) THEN 'human_replied'
    WHEN c.ai_dispatch_id IS DISTINCT FROM p_dispatch THEN 'superseded'
    WHEN cfg.account_id IS NULL THEN 'ai_off'
    WHEN NOT p_transfer AND NOT cfg.auto_reply_unlimited
      AND c.ai_reply_count >= cfg.auto_reply_max_per_conversation THEN 'reply_limit'
  END;
  IF denied IS NOT NULL THEN
    UPDATE public.ai_reply_dispatches
      SET outcome = denied, finished_at = now(),
          reason = CASE WHEN denied = 'paused' THEN coalesce(c.ai_pause_reason, 'legacy') END
      WHERE id = p_dispatch AND conversation_id = p_conversation AND account_id = p_account AND NOT send_reserved;
    RETURN false;
  END IF;
  UPDATE public.ai_reply_dispatches SET send_reserved = true
    WHERE id = p_dispatch AND conversation_id = p_conversation AND account_id = p_account AND NOT send_reserved;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT p_transfer THEN
    UPDATE public.conversations SET ai_reply_count = least(c.ai_reply_count::bigint + 1, 2147483647)
      WHERE id = c.id;
  END IF;
  RETURN true;
END;
$$;

-- ------------------------------------------------------------
-- 3. Petición de persona, reclamo o consulta médica
-- ------------------------------------------------------------
-- Pausa el chat y avisa en la misma transacción: un mensaje posterior del
-- cliente ya no puede anular la petición. `notice` es false si una persona
-- contestó antes y el aviso al cliente sobra.
CREATE OR REPLACE FUNCTION public.transfer_ai_request(
  p_account uuid, p_conversation uuid, p_contact uuid, p_source text, p_activity timestamptz,
  p_reason text, p_summary text, p_target uuid
) RETURNS TABLE(dispatch_id uuid, notice boolean, recipients uuid[])
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  last_inbound timestamptz;
  job uuid;
  send_notice boolean;
  notified uuid[];
BEGIN
  SELECT c.ai_last_inbound_at INTO last_inbound FROM public.conversations c
    WHERE c.id = p_conversation AND c.account_id = p_account FOR UPDATE;
  -- Entregado tarde: vale igual que si fuera el último mensaje del cliente.
  SELECT b.dispatch_id INTO job FROM public.begin_ai_reply(
    p_account, p_conversation, p_contact, 'message', p_source, greatest(p_activity, last_inbound)) b;
  IF job IS NULL THEN RETURN; END IF;
  send_notice := public.reserve_ai_reply(p_account, p_conversation, job, true);
  notified := ARRAY(SELECT public.finish_ai_handoff(p_account, p_conversation, job, p_reason, p_summary, p_target));
  UPDATE public.ai_reply_dispatches SET send_reserved = true, outcome = 'transferred', reason = p_reason, finished_at = now()
    WHERE id = job;
  RETURN QUERY SELECT job, send_notice, notified;
END;
$$;

-- ------------------------------------------------------------
-- 5. Transferencia de un flujo
-- ------------------------------------------------------------
-- Devuelve a quién avisar por push. Con un destinatario nuevo, la notificación
-- de la aplicación la crea el disparador de asignación.
CREATE OR REPLACE FUNCTION public.transfer_flow_conversation(
  p_account uuid, p_conversation uuid, p_target uuid, p_summary text
) RETURNS SETOF uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  team uuid[];
BEGIN
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  team := ARRAY(SELECT p.user_id FROM public.profiles p WHERE p.account_id = p_account
    AND p.account_role::text IN ('agent','supervisor','admin','owner'));
  IF NOT (p_target = ANY (team)) THEN p_target := NULL; END IF;

  UPDATE public.conversations SET
    status = 'pending',
    updated_at = now(),
    assigned_agent_id = coalesce(p_target, c.assigned_agent_id),
    ai_dispatch_id = NULL,
    ai_autoreply_disabled = true,
    -- Un reclamo o una pausa puesta a mano conserva su motivo.
    ai_pause_reason = CASE WHEN c.ai_autoreply_disabled
        AND c.ai_pause_reason IN ('medical', 'complaint', 'human_requested', 'manual')
      THEN c.ai_pause_reason ELSE 'needs_human' END,
    ai_handoff_summary = coalesce(nullif(btrim(p_summary), ''),
      CASE WHEN c.ai_autoreply_disabled THEN c.ai_handoff_summary END)
    WHERE id = c.id;

  IF p_target IS NOT NULL AND p_target IS DISTINCT FROM c.assigned_agent_id THEN
    RETURN NEXT p_target;
    RETURN;
  END IF;
  IF c.assigned_agent_id IS NOT NULL THEN team := ARRAY[c.assigned_agent_id]; END IF;
  INSERT INTO public.notifications(account_id, user_id, type, conversation_id, contact_id, title, body)
    SELECT p_account, member, 'ai_handoff', c.id, c.contact_id,
      'Conversación pendiente de atención', 'Revisa el motivo de la transferencia en la bandeja.'
      FROM unnest(team) AS member;
  RETURN QUERY SELECT unnest(team);
END;
$$;

REVOKE EXECUTE ON FUNCTION
  public.record_ai_reply_skip(uuid, uuid, text, text, timestamptz, text, text, text),
  public.begin_ai_reply(uuid, uuid, uuid, text, text, timestamptz),
  public.reserve_ai_reply(uuid, uuid, uuid, boolean),
  public.transfer_ai_request(uuid, uuid, uuid, text, timestamptz, text, text, uuid),
  public.transfer_flow_conversation(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.record_ai_reply_skip(uuid, uuid, text, text, timestamptz, text, text, text),
  public.begin_ai_reply(uuid, uuid, uuid, text, text, timestamptz),
  public.reserve_ai_reply(uuid, uuid, uuid, boolean),
  public.transfer_ai_request(uuid, uuid, uuid, text, timestamptz, text, text, uuid),
  public.transfer_flow_conversation(uuid, uuid, uuid, text) TO service_role;

-- ------------------------------------------------------------
-- 6. Base de conocimiento
-- ------------------------------------------------------------
-- Sin tildes y con «-ciones» en singular: el reductor español solo une
-- «devolución» con «devoluciones» cuando la tilde está puesta, y en WhatsApp
-- casi nunca lo está. Sin extensiones, para no depender de su esquema.
CREATE OR REPLACE FUNCTION public.ai_search_text(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT regexp_replace(
    normalize(regexp_replace(normalize(lower(p_text), NFD), '[̀-ͯ]', '', 'g'), NFC),
    'ciones\M', 'cion', 'g');
$$;
GRANT EXECUTE ON FUNCTION public.ai_search_text(text) TO authenticated, service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attrdef d
    JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
    WHERE d.adrelid = 'public.ai_knowledge_chunks'::regclass AND a.attname = 'fts'
      AND pg_get_expr(d.adbin, d.adrelid) LIKE '%ai_search_text%'
  ) THEN
    ALTER TABLE public.ai_knowledge_chunks DROP COLUMN IF EXISTS fts;
    ALTER TABLE public.ai_knowledge_chunks ADD COLUMN fts tsvector
      GENERATED ALWAYS AS (to_tsvector('pg_catalog.spanish'::regconfig, public.ai_search_text(content))) STORED;
  END IF;
END
$$;
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_fts_idx ON public.ai_knowledge_chunks USING gin (fts);

CREATE OR REPLACE FUNCTION public.match_ai_knowledge_fts(
  p_account_id uuid, p_query text, p_match_count integer
) RETURNS TABLE (id uuid, content text, rank real)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT c.id, c.content, ts_rank(c.fts, q.query) AS rank
  FROM public.ai_knowledge_chunks c,
    plainto_tsquery('pg_catalog.spanish'::regconfig, public.ai_search_text(p_query)) AS q(query)
  WHERE c.account_id = p_account_id AND c.fts @@ q.query
  ORDER BY rank DESC, c.id
  LIMIT greatest(p_match_count, 0);
$$;
REVOKE ALL ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) TO authenticated, service_role;

-- Sustituye los fragmentos de un documento de una vez: si algo falla, quedan
-- los anteriores. Con los permisos de quien llama.
CREATE OR REPLACE FUNCTION public.replace_ai_knowledge_chunks(
  p_account uuid, p_document uuid, p_chunks jsonb
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, extensions, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.ai_knowledge_documents WHERE id = p_document AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Knowledge document not found' USING ERRCODE = 'P0002'; END IF;
  DELETE FROM public.ai_knowledge_chunks WHERE document_id = p_document AND account_id = p_account;
  INSERT INTO public.ai_knowledge_chunks(document_id, account_id, chunk_index, content, embedding)
    SELECT p_document, p_account, t.position - 1, t.item->>'content', (t.item->>'embedding')::vector(1536)
    FROM jsonb_array_elements(p_chunks) WITH ORDINALITY AS t(item, position);
END;
$$;
REVOKE ALL ON FUNCTION public.replace_ai_knowledge_chunks(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_ai_knowledge_chunks(uuid, uuid, jsonb) TO authenticated, service_role;

-- Fragmentos sin vector en empresas con clave: un límite temporal del proveedor
-- o documentos anteriores a la clave. Tras 8 intentos espera a «Reindexar».
ALTER TABLE public.ai_knowledge_chunks
  ADD COLUMN IF NOT EXISTS embedding_attempts smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS embedding_retry_at timestamptz;
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_missing_embedding
  ON public.ai_knowledge_chunks(account_id) WHERE embedding IS NULL;

CREATE OR REPLACE FUNCTION public.claim_ai_embedding_backlog(p_limit integer)
RETURNS TABLE(account_id uuid, id uuid, content text)
LANGUAGE sql SET search_path = '' AS $$
  WITH due AS MATERIALIZED (
    SELECT k.id, k.account_id, k.embedding_retry_at
    FROM public.ai_knowledge_chunks k
    JOIN public.ai_configs a ON a.account_id = k.account_id
    WHERE k.embedding IS NULL AND k.embedding_attempts < 8
      AND (k.embedding_retry_at IS NULL OR k.embedding_retry_at <= now())
      AND a.is_active AND a.embeddings_api_key IS NOT NULL
  ), turn AS (
    SELECT d.account_id FROM due d ORDER BY d.embedding_retry_at NULLS FIRST, d.account_id LIMIT 1
  ), batch AS (
    SELECT k.id FROM public.ai_knowledge_chunks k
    WHERE k.id IN (SELECT d.id FROM due d JOIN turn USING (account_id))
    ORDER BY k.id LIMIT greatest(1, least(p_limit, 96))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.ai_knowledge_chunks k
  SET embedding_attempts = k.embedding_attempts + 1,
      embedding_retry_at = now() + least(interval '5 minutes' * power(2, k.embedding_attempts), interval '1 day')
  FROM batch WHERE k.id = batch.id
  RETURNING k.account_id, k.id, k.content;
$$;

CREATE OR REPLACE FUNCTION public.save_ai_embeddings(p_account uuid, p_rows jsonb)
RETURNS void LANGUAGE sql SET search_path = public, extensions, pg_temp AS $$
  UPDATE public.ai_knowledge_chunks k SET embedding = (r.item->>'embedding')::vector(1536)
  FROM jsonb_array_elements(p_rows) AS r(item)
  WHERE k.id = (r.item->>'id')::uuid AND k.account_id = p_account AND k.embedding IS NULL;
$$;
REVOKE ALL ON FUNCTION public.claim_ai_embedding_backlog(integer), public.save_ai_embeddings(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_embedding_backlog(integer), public.save_ai_embeddings(uuid, jsonb)
  TO service_role;

-- ------------------------------------------------------------
-- 7. Autorización de transcripciones
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_call_transcription_consent(
  p_account uuid, p_contact uuid, p_actor uuid, p_granted boolean,
  p_source text, p_reference text, p_purpose text, p_valid_until timestamptz
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE new_id uuid;
BEGIN
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.call_transcription_consents
    (account_id, contact_id, recorded_by, granted, evidence_source, evidence_reference, purpose, valid_until)
  VALUES (p_account, p_contact, p_actor, p_granted, p_source, p_reference, p_purpose, p_valid_until)
  RETURNING id INTO new_id;

  IF NOT p_granted THEN
    -- Also when the call just ended and Meta has not delivered the text yet.
    -- Text already received is kept; only its pending summary is cancelled.
    UPDATE public.call_transcripts t SET
      state = CASE WHEN t.state = 'processing' THEN 'unavailable' ELSE t.state END,
      summary_state = 'idle', media_id = NULL, media_digest = NULL
    FROM public.call_sessions s
    WHERE s.id = t.call_session_id AND s.account_id = p_account AND s.contact_id = p_contact
      AND (t.state = 'processing' OR t.summary_state = 'pending');
  END IF;
  RETURN new_id;
END
$$;
REVOKE EXECUTE ON FUNCTION
  public.record_call_transcription_consent(uuid,uuid,uuid,boolean,text,text,text,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.record_call_transcription_consent(uuid,uuid,uuid,boolean,text,text,text,timestamptz)
  TO service_role;

-- ------------------------------------------------------------
-- 8. Resúmenes
-- ------------------------------------------------------------
-- Cuántos mensajes cubre la nota y cuántas veces se amplió sin releer todo.
ALTER TABLE public.ai_conversation_summaries
  ADD COLUMN IF NOT EXISTS covered_messages integer,
  ADD COLUMN IF NOT EXISTS extensions_since_rebuild integer NOT NULL DEFAULT 0;

-- Como `claim_ai_summary_job`, pero empieza por las empresas menos atendidas en
-- esta pasada. `p_served` lleva una entrada por trabajo ya tomado.
CREATE OR REPLACE FUNCTION public.claim_next_ai_summary_job(p_served uuid[])
RETURNS TABLE (
  conversation_id uuid, account_id uuid, request_version bigint, lease_token uuid, attempts integer
)
LANGUAGE sql SET search_path = '' AS $$
  WITH due AS (
    SELECT j.conversation_id, c.account_id
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE j.available_at <= now() AND (j.lease_until IS NULL OR j.lease_until <= now())
    ORDER BY coalesce(cardinality(array_positions(p_served, c.account_id)), 0), j.available_at, j.conversation_id
    LIMIT 1
    FOR UPDATE OF j SKIP LOCKED
  )
  UPDATE public.ai_summary_jobs j
  SET lease_token = gen_random_uuid(),
      lease_until = now() + interval '5 minutes',
      attempts = j.attempts + 1
  FROM due
  WHERE j.conversation_id = due.conversation_id
  RETURNING j.conversation_id, due.account_id, j.request_version, j.lease_token, j.attempts;
$$;
REVOKE ALL ON FUNCTION public.claim_next_ai_summary_job(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_next_ai_summary_job(uuid[]) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('076', 'supabase/migrations/076_predictable_ai.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  077_notification_texts.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 077_notification_texts
--
-- Los avisos de asignación los redacta un trigger, y lo hacía en inglés
-- (UI-004). La regla nueva: el aviso guarda su tipo y sus datos, y la
-- pantalla lo redacta en su idioma. Para no romper a nadie:
--
--   * `title` y `body` siguen escribiéndose, ahora en español legible. La
--     aplicación desplegada antes de esta entrega solo lee esas dos
--     columnas y sigue mostrando un aviso completo.
--   * `data` es una columna nueva con los datos del aviso (quién, con qué
--     contacto, qué negocio). Una aplicación que no la conoce la ignora:
--     `select *` y Realtime solo añaden un campo.
--   * Los avisos ya guardados no cambian de texto; solo se les rellena
--     `data` cuando el texto antiguo se puede leer sin ambigüedad.
--
-- Va antes de desplegar la aplicación. Idempotente. Ejecutar en una
-- transacción.
-- ============================================================


SET LOCAL lock_timeout = '3s';

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS data JSONB NOT NULL DEFAULT '{}'::jsonb;

-- ------------------------------------------------------------
-- 1. Conversación asignada
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_conversation_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_agent_id IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.assigned_agent_id IS NULL
       OR NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Una autoasignación no avisa a nadie.
  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = NEW.contact_id;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
  END IF;

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body, data
  ) VALUES (
    NEW.account_id,
    NEW.assigned_agent_id,
    'conversation_assigned',
    NEW.id,
    NEW.contact_id,
    auth.uid(),
    'Conversación asignada',
    COALESCE(v_actor_name, 'Alguien') || ' te asignó una conversación con '
      || COALESCE(v_contact_name, 'un contacto'),
    jsonb_strip_nulls(jsonb_build_object(
      'actor_name', v_actor_name,
      'contact_name', v_contact_name
    ))
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Un fallo del aviso nunca debe impedir la asignación.
  RAISE WARNING 'Failed to create assignment notification for conversation %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------
-- 2. Negocio asignado
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_deal_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_assignee_user_id UUID;
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_to IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.assigned_to IS NULL
       OR NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to THEN
      RETURN NEW;
    END IF;
  END IF;

  SELECT user_id INTO v_assignee_user_id FROM profiles WHERE id = NEW.assigned_to;
  -- assigned_to sin perfil que se pueda resolver (clave antigua o datos de
  -- otra empresa): no hay a quién avisar.
  IF v_assignee_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NOT NULL AND auth.uid() = v_assignee_user_id THEN
    RETURN NEW;
  END IF;

  IF NEW.contact_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
    FROM contacts WHERE id = NEW.contact_id;
  END IF;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
  END IF;

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body, data
  ) VALUES (
    NEW.account_id,
    v_assignee_user_id,
    'deal_assigned',
    NEW.conversation_id,
    NEW.contact_id,
    auth.uid(),
    'Negocio asignado',
    COALESCE(v_actor_name, 'Alguien') || ' te asignó un negocio: ' ||
      COALESCE(NULLIF(NEW.title, ''), 'Negocio sin título') ||
      CASE WHEN v_contact_name IS NOT NULL THEN ' (' || v_contact_name || ')' ELSE '' END,
    jsonb_strip_nulls(jsonb_build_object(
      'actor_name', v_actor_name,
      'contact_name', v_contact_name,
      'deal_title', NULLIF(NEW.title, '')
    ))
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create deal-assignment notification for deal %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.notify_conversation_assigned() OWNER TO postgres;
ALTER FUNCTION public.notify_deal_assigned() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notify_conversation_assigned() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_deal_assigned() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- 3. Avisos ya guardados: solo `data`, y solo si el texto antiguo se lee
--    sin ambigüedad. `title` y `body` no se tocan.
-- ------------------------------------------------------------
UPDATE public.notifications n
SET data = jsonb_strip_nulls(jsonb_build_object(
  'actor_name', NULLIF(NULLIF(m[1], 'Someone'), ''),
  'contact_name', NULLIF(NULLIF(m[2], 'a contact'), '')
))
FROM (
  SELECT id, regexp_match(body, '^(.+?) assigned you a conversation with (.+)$') AS m
  FROM public.notifications
  WHERE type = 'conversation_assigned' AND data = '{}'::jsonb AND body IS NOT NULL
) parsed
WHERE n.id = parsed.id AND parsed.m IS NOT NULL;

INSERT INTO public.schema_release (version, bundle)
VALUES ('077', 'supabase/migrations/077_notification_texts.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  078_background_jobs.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 078_background_jobs
--
-- Cola duradera de trabajos de fondo. El trabajo queda escrito antes de
-- hacerse, así que un reinicio o un fallo lo retrasan pero no lo pierden:
--
--   1. `background_jobs`: un trabajo por fila. Quien lo toma tiene una
--      reserva con caducidad; si muere, otro lo retoma.
--   2. Con `order_key`, los trabajos de un mismo hilo van de uno en uno y en
--      orden. El que agota sus intentos queda `failed` y deja paso.
--   3. `account_job_settings`: interruptor por empresa. Sin fila, apagado.
--   4. Un mensaje entrante y el trabajo de atenderlo se guardan a la vez.
--   5. Un webhook saliente se desactiva tras un día sin responder, no tras
--      una ráfaga, y antes se avisa a los administradores.
--
-- Se aplica ANTES de desplegar. Solo añade: la aplicación anterior no usa
-- nada de esto. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Tablas
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.background_jobs (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 64),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  order_key text,
  dedupe_key text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  run_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);

COMMENT ON TABLE public.background_jobs IS
  'Trabajos de fondo (078). Al terminar bien se borra el contenido y queda la fila, que impide repetirlo.';
COMMENT ON COLUMN public.background_jobs.order_key IS
  'Los trabajos de una empresa y tipo con la misma clave van de uno en uno y en orden de llegada.';
COMMENT ON COLUMN public.background_jobs.dedupe_key IS
  'Un solo trabajo por empresa, tipo y clave mientras exista la fila.';

CREATE UNIQUE INDEX IF NOT EXISTS background_jobs_dedupe
  ON public.background_jobs (account_id, kind, dedupe_key) WHERE dedupe_key IS NOT NULL;
-- La garantía de orden no depende solo de la función que reserva.
CREATE UNIQUE INDEX IF NOT EXISTS background_jobs_one_running
  ON public.background_jobs (account_id, kind, order_key)
  WHERE status = 'running' AND order_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS background_jobs_open
  ON public.background_jobs (kind, account_id, id) WHERE status IN ('pending', 'running');
CREATE INDEX IF NOT EXISTS background_jobs_open_order
  ON public.background_jobs (account_id, kind, order_key, id)
  WHERE status IN ('pending', 'running') AND order_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS background_jobs_due
  ON public.background_jobs (run_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS background_jobs_finished
  ON public.background_jobs (status, finished_at) WHERE status IN ('done', 'failed');

CREATE TABLE IF NOT EXISTS public.account_job_settings (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  queue_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.account_job_settings IS
  'Interruptor de la cola por empresa (078). Solo decide por dónde entra lo nuevo: lo pendiente se termina siempre.';

ALTER TABLE public.background_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_job_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.background_jobs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.account_job_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.background_jobs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_job_settings TO service_role;

-- ------------------------------------------------------------
-- 2. Añadir
-- ------------------------------------------------------------

-- `p_jobs`: lista de { account_id, kind, payload, order_key, dedupe_key,
-- run_at, lease_seconds }. Todos o ninguno, y en el orden de la lista. Con
-- `lease_seconds` el trabajo nace reservado para quien lo añade. No devuelve
-- los que ya existían.
CREATE OR REPLACE FUNCTION public.enqueue_background_jobs(p_jobs jsonb)
RETURNS TABLE (id bigint, account_id uuid, kind text, dedupe_key text, attempts integer, lease_token uuid, created_at timestamptz, started_at timestamptz)
LANGUAGE sql
SET search_path = ''
AS $$
  INSERT INTO public.background_jobs AS j
    (account_id, kind, payload, order_key, dedupe_key, run_at, status, attempts, lease_token, lease_until, started_at)
  SELECT (item->>'account_id')::uuid, item->>'kind', coalesce(item->'payload', '{}'::jsonb),
    item->>'order_key', item->>'dedupe_key', coalesce((item->>'run_at')::timestamptz, now()),
    CASE WHEN lease IS NULL THEN 'pending' ELSE 'running' END,
    CASE WHEN lease IS NULL THEN 0 ELSE 1 END,
    CASE WHEN lease IS NULL THEN NULL ELSE gen_random_uuid() END,
    now() + make_interval(secs => lease),
    CASE WHEN lease IS NULL THEN NULL ELSE now() END
  FROM jsonb_array_elements(p_jobs) WITH ORDINALITY AS list(item, position)
  CROSS JOIN LATERAL (SELECT (item->>'lease_seconds')::double precision AS lease) AS l
  ORDER BY position
  ON CONFLICT (account_id, kind, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
  RETURNING j.id, j.account_id, j.kind, j.dedupe_key, j.attempts, j.lease_token, j.created_at, j.started_at;
$$;

-- ------------------------------------------------------------
-- 3. Reservar, prolongar y terminar
-- ------------------------------------------------------------

-- Toma un trabajo vencido. `p_lanes` limita cada tipo en total y por empresa:
-- { "tipo": { "total": 8, "account": 3 } }. Empieza por la empresa con menos
-- trabajos en curso, para que una ráfaga de una no detenga a las demás.
CREATE OR REPLACE FUNCTION public.claim_background_job(p_lanes jsonb, p_lease_seconds double precision DEFAULT 90)
RETURNS TABLE (id bigint, account_id uuid, kind text, payload jsonb, attempts integer, lease_token uuid, created_at timestamptz, started_at timestamptz)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_id bigint;
BEGIN
  -- Las reservas van de una en una: así los límites y el orden se deciden
  -- viendo las anteriores ya confirmadas.
  PERFORM pg_catalog.pg_advisory_xact_lock(78, 0);
  LOOP
    WITH lanes AS (
      SELECT l.key AS kind, (l.value->>'total')::integer AS total, (l.value->>'account')::integer AS per_account
      FROM jsonb_each(p_lanes) AS l
    ), busy AS (
      SELECT j.kind, j.account_id, count(*) AS n
      FROM public.background_jobs j
      WHERE j.status = 'running' AND j.lease_until > now() AND j.kind IN (SELECT lanes.kind FROM lanes)
      GROUP BY j.kind, j.account_id
    ), waiting AS (
      SELECT DISTINCT j.kind, j.account_id
      FROM public.background_jobs j
      WHERE j.status IN ('pending', 'running') AND j.kind IN (SELECT lanes.kind FROM lanes)
    )
    SELECT head.id INTO v_id
    FROM waiting w
    JOIN lanes ON lanes.kind = w.kind
    LEFT JOIN busy ON busy.kind = w.kind AND busy.account_id = w.account_id
    CROSS JOIN LATERAL (
      SELECT j.id, j.run_at
      FROM public.background_jobs j
      WHERE j.kind = w.kind AND j.account_id = w.account_id
        AND (
          (j.status = 'running' AND j.lease_until <= now())
          OR (j.status = 'pending' AND j.run_at <= now() AND (
            j.order_key IS NULL OR NOT EXISTS (
              SELECT 1 FROM public.background_jobs o
              WHERE o.account_id = j.account_id AND o.kind = j.kind AND o.order_key = j.order_key
                AND o.status IN ('pending', 'running')
                AND (o.id < j.id OR o.status = 'running') AND o.id <> j.id
            )
          ))
        )
      ORDER BY j.id
      LIMIT 1
    ) AS head
    WHERE coalesce(busy.n, 0) < lanes.per_account
      AND coalesce((SELECT sum(b.n) FROM busy b WHERE b.kind = w.kind), 0) < lanes.total
    ORDER BY coalesce(busy.n, 0), head.run_at, head.id
    LIMIT 1;

    IF v_id IS NULL THEN RETURN; END IF;

    -- Quien tenía la reserva vencida puede haber terminado justo ahora.
    RETURN QUERY
      UPDATE public.background_jobs j
        SET status = 'running', attempts = j.attempts + 1, lease_token = gen_random_uuid(),
            lease_until = now() + make_interval(secs => p_lease_seconds),
            started_at = coalesce(j.started_at, now())
        WHERE j.id = (
          SELECT c.id FROM public.background_jobs c
          WHERE c.id = v_id AND (c.status = 'pending' OR (c.status = 'running' AND c.lease_until <= now()))
          FOR UPDATE SKIP LOCKED
        )
        RETURNING j.id, j.account_id, j.kind, j.payload, j.attempts, j.lease_token, j.created_at, j.started_at;
    IF FOUND THEN RETURN; END IF;
    PERFORM pg_catalog.pg_sleep(0.01);
  END LOOP;
END;
$$;

-- Devuelve false si la reserva ya es de otro.
CREATE OR REPLACE FUNCTION public.extend_background_job(p_id bigint, p_token uuid, p_lease_seconds double precision DEFAULT 90)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.background_jobs
    SET lease_until = now() + make_interval(secs => p_lease_seconds)
    WHERE id = p_id AND lease_token = p_token AND status = 'running';
  RETURN FOUND;
END;
$$;

-- `p_outcome`: done, retry (vuelve a intentarse dentro de `p_retry_seconds`) o
-- failed. Devuelve false si la reserva ya es de otro.
CREATE OR REPLACE FUNCTION public.finish_background_job(
  p_id bigint, p_token uuid, p_outcome text,
  p_retry_seconds double precision DEFAULT 0, p_error text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('done', 'retry', 'failed') THEN
    RAISE EXCEPTION 'Unknown job outcome' USING ERRCODE = '22023';
  END IF;
  UPDATE public.background_jobs
    SET status = CASE p_outcome WHEN 'retry' THEN 'pending' ELSE p_outcome END,
        run_at = CASE p_outcome WHEN 'retry' THEN now() + make_interval(secs => p_retry_seconds) ELSE run_at END,
        payload = CASE p_outcome WHEN 'done' THEN '{}'::jsonb ELSE payload END,
        last_error = CASE p_outcome WHEN 'done' THEN NULL ELSE left(p_error, 500) END,
        finished_at = CASE p_outcome WHEN 'retry' THEN NULL ELSE now() END,
        lease_token = NULL, lease_until = NULL
    WHERE id = p_id AND lease_token = p_token AND status = 'running';
  RETURN FOUND;
END;
$$;

-- ------------------------------------------------------------
-- 4. Mensaje entrante con su trabajo
-- ------------------------------------------------------------

-- `record_inbound_message` (075) y, en la misma transacción, el trabajo de
-- atenderlo: no puede quedar un mensaje guardado que nadie vaya a atender.
CREATE OR REPLACE FUNCTION public.record_inbound_message_job(
  p_account uuid,
  p_conversation uuid,
  p_wamid text,
  p_at timestamptz,
  p_content_type text,
  p_content_text text,
  p_preview text,
  p_media_url text,
  p_reply_to uuid,
  p_interactive_reply_id text,
  p_kind text,
  p_turn jsonb
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_first boolean;
BEGIN
  v_first := public.record_inbound_message(p_account, p_conversation, p_wamid, p_at, p_content_type,
    p_content_text, p_preview, p_media_url, p_reply_to, p_interactive_reply_id);
  INSERT INTO public.background_jobs (account_id, kind, payload, order_key, dedupe_key)
    VALUES (p_account, p_kind, p_turn || jsonb_build_object('isFirstInboundMessage', v_first),
      p_conversation::text, p_wamid)
    ON CONFLICT (account_id, kind, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  RETURN v_first;
END;
$$;

-- ------------------------------------------------------------
-- 5. Webhooks salientes
-- ------------------------------------------------------------

ALTER TABLE public.webhook_endpoints
  ADD COLUMN IF NOT EXISTS failing_since timestamptz,
  ADD COLUMN IF NOT EXISTS warned_at timestamptz;

COMMENT ON COLUMN public.webhook_endpoints.failing_since IS
  'Primer fallo de la racha actual. Solo vale si failure_count > 0 (078).';

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned', 'task_due', 'ai_handoff', 'missed_call', 'webhook_failing'));

-- Anota una entrega. Avisa a los administradores cuando la racha de fallos
-- dura `p_warn_after` y desactiva el destino cuando además suma
-- `p_max_failures` fallos y dura `p_disable_after`. Devuelve ok, failing,
-- warned o disabled; NULL si el destino ya no existe.
CREATE OR REPLACE FUNCTION public.record_webhook_result(
  p_account uuid,
  p_endpoint uuid,
  p_ok boolean,
  p_max_failures integer DEFAULT 15,
  p_warn_after interval DEFAULT '15 minutes',
  p_disable_after interval DEFAULT '24 hours'
) RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  e public.webhook_endpoints%ROWTYPE;
  v_since timestamptz;
  v_warned timestamptz;
  v_result text := 'failing';
  v_host text;
BEGIN
  SELECT * INTO e FROM public.webhook_endpoints
    WHERE id = p_endpoint AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF p_ok THEN
    UPDATE public.webhook_endpoints
      SET failure_count = 0, failing_since = NULL, warned_at = NULL, last_delivery_at = now()
      WHERE id = e.id;
    RETURN 'ok';
  END IF;

  -- Reactivarlo pone el contador a cero: empieza otra racha.
  IF e.failure_count > 0 THEN
    v_since := coalesce(e.failing_since, now());
    v_warned := e.warned_at;
  ELSE
    v_since := now();
  END IF;

  IF e.is_active AND e.failure_count + 1 >= p_max_failures AND v_since <= now() - p_disable_after
     AND v_warned IS NOT NULL THEN
    v_result := 'disabled';
  ELSIF e.is_active AND v_warned IS NULL AND v_since <= now() - p_warn_after THEN
    v_result := 'warned';
    v_warned := now();
  END IF;

  UPDATE public.webhook_endpoints
    SET failure_count = e.failure_count + 1, failing_since = v_since, warned_at = v_warned,
        is_active = e.is_active AND v_result <> 'disabled'
    WHERE id = e.id;

  IF v_result IN ('warned', 'disabled') THEN
    v_host := coalesce(substring(e.url FROM '^https?://(?:[^/@]*@)?([^/:?#]+)'), 'tu servidor');
    INSERT INTO public.notifications (account_id, user_id, type, title, body)
    SELECT p_account, p.user_id, 'webhook_failing',
      CASE v_result WHEN 'disabled' THEN 'Webhook desactivado' ELSE 'Un webhook no responde' END,
      CASE v_result
        WHEN 'disabled' THEN v_host || ' lleva más de un día sin recibir eventos. Revisa la integración y vuelve a activarlo desde la API.'
        ELSE v_host || ' no está recibiendo los eventos. Los seguimos reintentando; si continúa un día así, se desactivará.'
      END
    FROM public.profiles p
    WHERE p.account_id = p_account AND p.account_role::text IN ('owner', 'admin');
  END IF;
  RETURN v_result;
END;
$$;

-- ------------------------------------------------------------
-- 6. Solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.enqueue_background_jobs(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_background_job(jsonb, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.extend_background_job(bigint, uuid, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_background_job(bigint, uuid, text, double precision, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_inbound_message_job(uuid, uuid, text, timestamptz, text, text, text, text, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_webhook_result(uuid, uuid, boolean, integer, interval, interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_background_jobs(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_background_job(jsonb, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.extend_background_job(bigint, uuid, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_background_job(bigint, uuid, text, double precision, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_inbound_message_job(uuid, uuid, text, timestamptz, text, text, text, text, uuid, text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_webhook_result(uuid, uuid, boolean, integer, interval, interval) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('078', 'supabase/migrations/078_background_jobs.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  079_server_campaigns.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 079_server_campaigns
--
--   1. Una plantilla por empresa, nombre e idioma (antes, por autor).
--   2. Campañas que envía el servidor: cada destinatario se reserva antes de
--      llamar a Meta, y se pueden pausar, reanudar y cancelar.
--   3. `broadcast_opt_outs`: quién no quiere campañas. Se comprueba al enviar.
--   4. `send_requests`: una petición repetida con la misma clave devuelve el
--      mismo resultado.
--
-- Se aplica ANTES de desplegar. La aplicación anterior sigue funcionando: sus
-- campañas nacen con `delivery_mode = ’browser’` y el servidor no las toca.
-- Necesita la 078. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Plantillas
-- ------------------------------------------------------------

-- De cada grupo queda la que Meta conoce y tiene aprobada; si hay varias, la
-- más reciente. Sin idioma cuenta como en_US.
DELETE FROM public.message_templates t
USING (
  SELECT id, row_number() OVER (
    PARTITION BY account_id, name, coalesce(language, 'en_US')
    ORDER BY (meta_template_id IS NOT NULL AND meta_template_id NOT LIKE 'dry-run-%') DESC,
      (status = 'APPROVED') DESC, updated_at DESC NULLS LAST, id
  ) AS position
  FROM public.message_templates
) ranked
WHERE ranked.id = t.id AND ranked.position > 1;

-- El índice por autor abarca todas sus empresas: si ya tiene la misma en_US en
-- otra, esta se queda como estaba.
UPDATE public.message_templates t SET language = 'en_US'
WHERE t.language IS NULL AND NOT EXISTS (
  SELECT FROM public.message_templates o
  WHERE o.user_id = t.user_id AND o.name = t.name AND o.id <> t.id
    AND (o.language = 'en_US' OR (o.language IS NULL AND o.id < t.id))
);

-- El índice por autor se conserva: la aplicación anterior guarda con él.
CREATE UNIQUE INDEX IF NOT EXISTS message_templates_account_name_language_key
  ON public.message_templates (account_id, name, language);

-- ------------------------------------------------------------
-- 2. Campañas
-- ------------------------------------------------------------

ALTER TABLE public.broadcasts
  ADD COLUMN IF NOT EXISTS delivery_mode text NOT NULL DEFAULT 'browser',
  ADD COLUMN IF NOT EXISTS header_media_url text,
  ADD COLUMN IF NOT EXISTS pause_reason text;
ALTER TABLE public.broadcasts DROP CONSTRAINT IF EXISTS broadcasts_delivery_mode_check;
ALTER TABLE public.broadcasts ADD CONSTRAINT broadcasts_delivery_mode_check
  CHECK (delivery_mode IN ('browser', 'server'));
ALTER TABLE public.broadcasts DROP CONSTRAINT IF EXISTS broadcasts_status_check;
ALTER TABLE public.broadcasts ADD CONSTRAINT broadcasts_status_check
  CHECK (status IN ('draft', 'scheduled', 'sending', 'paused', 'sent', 'failed', 'cancelled'));

ALTER TABLE public.broadcast_recipients
  ADD COLUMN IF NOT EXISTS send_params jsonb,
  ADD COLUMN IF NOT EXISTS attempted_at timestamptz,
  ADD COLUMN IF NOT EXISTS outcome_code text;
ALTER TABLE public.broadcast_recipients DROP CONSTRAINT IF EXISTS broadcast_recipients_status_check;
ALTER TABLE public.broadcast_recipients ADD CONSTRAINT broadcast_recipients_status_check
  CHECK (status IN ('pending', 'sending', 'sent', 'delivered', 'read', 'replied', 'failed', 'unconfirmed', 'skipped'));

COMMENT ON COLUMN public.broadcast_recipients.status IS
  'sending: reservado, Meta puede haberlo recibido ya. unconfirmed: no se sabe si llegó; no se reenvía solo. skipped: no se le envió a propósito.';
COMMENT ON COLUMN public.broadcast_recipients.send_params IS
  'Valores de la plantilla para esta persona. Se borran al enviarse.';

CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_pending
  ON public.broadcast_recipients (broadcast_id, id) WHERE status = 'pending';

-- ------------------------------------------------------------
-- 3. Bajas
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.broadcast_opt_outs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  phone_normalized text CHECK (phone_normalized <> ''),
  source text NOT NULL CHECK (source IN ('keyword', 'manual')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_at timestamptz
);
COMMENT ON TABLE public.broadcast_opt_outs IS
  'Quién no quiere campañas. Vale también por teléfono, para que la baja sobreviva a fusionar o volver a importar el contacto. Volver a admitirlas cierra la fila, no la borra.';

CREATE UNIQUE INDEX IF NOT EXISTS broadcast_opt_outs_phone
  ON public.broadcast_opt_outs (account_id, phone_normalized) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS broadcast_opt_outs_contact
  ON public.broadcast_opt_outs (account_id, contact_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.broadcast_settings (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  opt_out_keywords text[] CHECK (cardinality(opt_out_keywords) <= 30),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN public.broadcast_settings.opt_out_keywords IS
  'Mensajes que dan de baja de las campañas. NULL: los de la aplicación. Vacío: ninguno.';

ALTER TABLE public.broadcast_opt_outs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.broadcast_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.broadcast_opt_outs, public.broadcast_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.broadcast_opt_outs, public.broadcast_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.broadcast_opt_outs, public.broadcast_settings TO service_role;

DROP POLICY IF EXISTS broadcast_opt_outs_select ON public.broadcast_opt_outs;
CREATE POLICY broadcast_opt_outs_select ON public.broadcast_opt_outs FOR SELECT TO authenticated
  USING (account_id = (SELECT public.permitted_account('contacts.read')));
DROP POLICY IF EXISTS broadcast_settings_select ON public.broadcast_settings;
CREATE POLICY broadcast_settings_select ON public.broadcast_settings FOR SELECT TO authenticated
  USING (public.is_account_member(account_id));

-- Contactos de baja que puede ver quien pregunta (decide RLS).
CREATE OR REPLACE FUNCTION public.broadcast_opted_out_contacts()
RETURNS TABLE (id uuid)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT c.id FROM public.broadcast_opt_outs o
    JOIN public.contacts c ON c.id = o.contact_id AND c.account_id = o.account_id
    WHERE o.revoked_at IS NULL
  UNION
  SELECT c.id FROM public.broadcast_opt_outs o
    JOIN public.contacts c ON c.account_id = o.account_id AND c.phone_normalized = o.phone_normalized
    WHERE o.revoked_at IS NULL;
$$;

-- Devuelve true si cambió algo.
CREATE OR REPLACE FUNCTION public.set_broadcast_opt_out(
  p_account uuid, p_contact uuid, p_opted_out boolean, p_source text, p_user uuid DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_phone text;
BEGIN
  SELECT nullif(phone_normalized, '') INTO v_phone
    FROM public.contacts WHERE id = p_contact AND account_id = p_account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contact not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_opted_out THEN
    INSERT INTO public.broadcast_opt_outs (account_id, contact_id, phone_normalized, source, created_by)
      VALUES (p_account, p_contact, v_phone, p_source, p_user)
      ON CONFLICT DO NOTHING;
  ELSE
    UPDATE public.broadcast_opt_outs SET revoked_at = now(), revoked_by = p_user
      WHERE account_id = p_account AND revoked_at IS NULL
        AND (contact_id = p_contact OR phone_normalized = v_phone);
  END IF;
  RETURN FOUND;
END;
$$;

-- ------------------------------------------------------------
-- 4. Envío de una campaña
-- ------------------------------------------------------------

-- Deja un trabajo en espera si la campaña está en marcha y no tiene ninguno.
CREATE OR REPLACE FUNCTION public.queue_broadcast(p_account uuid, p_broadcast uuid, p_delay_seconds double precision DEFAULT 0)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM public.broadcasts
    WHERE id = p_broadcast AND account_id = p_account AND delivery_mode = 'server' AND status = 'sending'
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.background_jobs
    WHERE account_id = p_account AND kind = 'campaign.send' AND order_key = p_broadcast::text AND status = 'pending'
  ) THEN
    PERFORM public.enqueue_background_jobs(jsonb_build_array(jsonb_build_object(
      'account_id', p_account, 'kind', 'campaign.send', 'order_key', p_broadcast,
      'payload', jsonb_build_object('broadcastId', p_broadcast),
      'run_at', now() + make_interval(secs => p_delay_seconds))));
  END IF;
  RETURN true;
END;
$$;

-- Empieza o reanuda. Devuelve false si la campaña no estaba en pausa o si su
-- lista de destinatarios quedó a medias.
CREATE OR REPLACE FUNCTION public.start_broadcast(p_account uuid, p_broadcast uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.broadcasts SET status = 'sending', pause_reason = NULL
    WHERE id = p_broadcast AND account_id = p_account AND delivery_mode = 'server' AND status = 'paused'
      AND total_recipients = (SELECT count(*) FROM public.broadcast_recipients r WHERE r.broadcast_id = p_broadcast);
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN public.queue_broadcast(p_account, p_broadcast);
END;
$$;

-- Reserva a la siguiente persona. `state`: send (hay que enviarle), done (no
-- queda nadie y la campaña se cerró) o stopped (en pausa, cancelada o borrada).
CREATE OR REPLACE FUNCTION public.claim_broadcast_recipient(p_account uuid, p_broadcast uuid)
RETURNS TABLE (state text, recipient_id uuid, phone text, send_params jsonb)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_next record;
  v_code text;
BEGIN
  -- Con la fila de la campaña bloqueada, una pausa vale desde el siguiente envío.
  PERFORM 1 FROM public.broadcasts b
    WHERE b.id = p_broadcast AND b.account_id = p_account AND b.delivery_mode = 'server' AND b.status = 'sending'
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'stopped', NULL::uuid, NULL::text, NULL::jsonb;
    RETURN;
  END IF;

  LOOP
    SELECT r.id, r.contact_id, r.send_params, c.phone_normalized AS contact_phone,
        coalesce(nullif(regexp_replace(r.send_params->>'to', '\D', '', 'g'), ''), nullif(c.phone_normalized, '')) AS phone
      INTO v_next
      FROM public.broadcast_recipients r
      LEFT JOIN public.contacts c ON c.id = r.contact_id AND c.account_id = p_account
      WHERE r.broadcast_id = p_broadcast AND r.status = 'pending'
      ORDER BY r.id LIMIT 1
      FOR NO KEY UPDATE OF r;
    EXIT WHEN NOT FOUND;

    v_code := CASE
      WHEN v_next.contact_phone IS NULL THEN 'contact_deleted'
      WHEN v_next.phone IS NULL THEN 'no_phone'
      WHEN EXISTS (
        SELECT 1 FROM public.broadcast_opt_outs o
        WHERE o.account_id = p_account AND o.revoked_at IS NULL
          AND (o.contact_id = v_next.contact_id OR o.phone_normalized IN (v_next.contact_phone, v_next.phone))
      ) THEN 'opted_out'
    END;
    IF v_code IS NULL THEN
      UPDATE public.broadcast_recipients r SET status = 'sending', attempted_at = now() WHERE r.id = v_next.id;
      RETURN QUERY SELECT 'send', v_next.id, v_next.phone, v_next.send_params;
      RETURN;
    END IF;
    UPDATE public.broadcast_recipients r
      SET status = CASE v_code WHEN 'no_phone' THEN 'failed' ELSE 'skipped' END,
          outcome_code = v_code, send_params = NULL
      WHERE r.id = v_next.id;
  END LOOP;

  UPDATE public.broadcasts b SET status = CASE
      WHEN NOT EXISTS (
        SELECT 1 FROM public.broadcast_recipients r
        WHERE r.broadcast_id = p_broadcast AND r.status NOT IN ('failed', 'skipped')
      ) AND EXISTS (
        SELECT 1 FROM public.broadcast_recipients r WHERE r.broadcast_id = p_broadcast AND r.status = 'failed'
      ) THEN 'failed' ELSE 'sent' END
    WHERE b.id = p_broadcast;
  RETURN QUERY SELECT 'done', NULL::uuid, NULL::text, NULL::jsonb;
END;
$$;

-- Detiene para siempre. Vale también para las que dejó a medias un navegador.
CREATE OR REPLACE FUNCTION public.cancel_broadcast(p_account uuid, p_broadcast uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.broadcasts SET status = 'cancelled', pause_reason = NULL
    WHERE id = p_broadcast AND account_id = p_account AND status IN ('sending', 'paused');
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.broadcast_recipients SET status = 'skipped', outcome_code = 'cancelled', send_params = NULL
    WHERE broadcast_id = p_broadcast AND status = 'pending';
  RETURN true;
END;
$$;

-- ------------------------------------------------------------
-- 5. Peticiones de envío
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.send_requests (
  -- El mensaje o la campaña que resulta lleva este mismo identificador.
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (char_length(scope) BETWEEN 1 AND 40),
  idempotency_key text CHECK (char_length(idempotency_key) BETWEEN 1 AND 255),
  request_hash text,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'done', 'unconfirmed')),
  whatsapp_message_id text,
  response_status integer,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
COMMENT ON TABLE public.send_requests IS
  'Se escribe antes de llamar a Meta. Con clave, repetir la petición devuelve la misma respuesta. Sin contenido del mensaje.';
CREATE UNIQUE INDEX IF NOT EXISTS send_requests_key
  ON public.send_requests (account_id, scope, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS send_requests_created ON public.send_requests (created_at);

ALTER TABLE public.send_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.send_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.send_requests TO service_role;

-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.broadcast_opted_out_contacts() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.broadcast_opted_out_contacts() TO authenticated;
REVOKE ALL ON FUNCTION public.set_broadcast_opt_out(uuid, uuid, boolean, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_broadcast(uuid, uuid, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_broadcast(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_broadcast_recipient(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_broadcast(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_broadcast_opt_out(uuid, uuid, boolean, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.queue_broadcast(uuid, uuid, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.start_broadcast(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_broadcast_recipient(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_broadcast(uuid, uuid) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('079', 'supabase/migrations/079_server_campaigns.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  080_engine_integrity.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 080_engine_integrity
--
-- Automatizaciones y flujos:
--
--   1. `accounts.timezone`: zona horaria de la empresa, America/Lima por
--      defecto. La usan las condiciones por hora.
--   2. Esperas: una por contacto y paso, con reserva que caduca y el paso en
--      curso anotado, para retomarlas sin repetir lo que ya salió.
--   3. El historial de una automatización empieza en `running`.
--   4. `automations.updated_by`: quién guardó los pasos por última vez.
--   5. Flujos: un solo mensaje del cliente mueve la ejecución a la vez, y el
--      guardado sustituye los nodos en una transacción.
--   6. Al borrar un contacto se cancelan sus esperas y se vacía lo que
--      escribió en los flujos.
--
-- Se aplica ANTES de desplegar. La aplicación anterior sigue funcionando:
-- solo hay columnas con valor por defecto, estados nuevos que no escribe y
-- funciones que no usa. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Zona horaria de la empresa
-- ------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'accounts' AND column_name = 'timezone'
  ) THEN
    ALTER TABLE public.accounts ADD COLUMN timezone text NOT NULL DEFAULT 'America/Lima';
    -- Quien ya eligió una zona para sus resúmenes o sus llamadas la conserva.
    -- ’UTC’ es el valor de fábrica de ambos ajustes, no una elección.
    UPDATE public.accounts a SET timezone = chosen.zone
    FROM (
      SELECT DISTINCT ON (account_id) account_id, zone
      FROM (
        SELECT account_id, summary_time_zone AS zone, 1 AS priority FROM public.ai_configs
        UNION ALL
        SELECT account_id, timezone, 2 FROM public.call_workspace_settings
      ) configured
      WHERE zone <> 'UTC' AND EXISTS (SELECT FROM pg_catalog.pg_timezone_names WHERE name = configured.zone)
      ORDER BY account_id, priority
    ) chosen
    WHERE chosen.account_id = a.id AND chosen.zone <> a.timezone;
  END IF;
END $$;

COMMENT ON COLUMN public.accounts.timezone IS
  'Zona IANA de la empresa (080). Solo la cambia el servidor.';

CREATE OR REPLACE FUNCTION public.check_account_timezone()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'Invalid account time zone: %', NEW.timezone USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_account_timezone() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS check_account_timezone ON public.accounts;
CREATE TRIGGER check_account_timezone
  BEFORE UPDATE OF timezone ON public.accounts
  FOR EACH ROW WHEN (OLD.timezone IS DISTINCT FROM NEW.timezone)
  EXECUTE FUNCTION public.check_account_timezone();

-- ------------------------------------------------------------
-- 2. Esperas de las automatizaciones
-- ------------------------------------------------------------

ALTER TABLE public.automation_pending_executions
  ADD COLUMN IF NOT EXISTS resume_after_step_id uuid,
  ADD COLUMN IF NOT EXISTS stop_at_step_id uuid,
  ADD COLUMN IF NOT EXISTS running_step_id uuid,
  ADD COLUMN IF NOT EXISTS claim_token uuid,
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.automation_pending_executions.resume_after_step_id IS
  'Último paso terminado: se sigue por el siguiente. Sin clave ajena, porque guardar la automatización borra y vuelve a crear sus pasos. Nulo en las esperas anteriores a la 080.';
COMMENT ON COLUMN public.automation_pending_executions.stop_at_step_id IS
  'Condición de cuya rama no se sale, porque la aplicación anterior a la 080 ya siguió por debajo al aparcar la rama. Nulo: se sigue hasta el final.';
COMMENT ON COLUMN public.automation_pending_executions.running_step_id IS
  'Paso empezado y sin confirmar. Si la reserva caduca con él puesto, no se sabe si llegó al cliente.';

ALTER TABLE public.automation_pending_executions
  DROP CONSTRAINT IF EXISTS automation_pending_executions_status_check;
ALTER TABLE public.automation_pending_executions
  ADD CONSTRAINT automation_pending_executions_status_check
  CHECK (status IN ('pending', 'running', 'done', 'failed', 'cancelled'));

CREATE INDEX IF NOT EXISTS idx_automation_pending_contact
  ON public.automation_pending_executions (contact_id, automation_id) WHERE status IN ('pending', 'running');
CREATE INDEX IF NOT EXISTS idx_automation_pending_running
  ON public.automation_pending_executions (claimed_at) WHERE status = 'running';

-- Aparca una ejecución en un paso «esperar». Sustituye la espera anterior del
-- mismo contacto en el mismo paso, que queda `cancelled`.
DROP FUNCTION IF EXISTS public.schedule_automation_wait(uuid, uuid, uuid, uuid, jsonb, double precision);
CREATE OR REPLACE FUNCTION public.schedule_automation_wait(
  p_automation uuid, p_step uuid, p_contact uuid, p_log uuid,
  p_context jsonb, p_delay_seconds double precision, p_stop_at uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_step public.automation_steps;
  v_automation public.automations;
  v_replaced uuid[];
  v_id uuid;
BEGIN
  SELECT * INTO STRICT v_automation FROM public.automations WHERE id = p_automation;
  SELECT * INTO STRICT v_step FROM public.automation_steps WHERE id = p_step AND automation_id = p_automation;

  IF p_contact IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_automation::text || p_step::text || p_contact::text, 80));
    WITH replaced AS (
      UPDATE public.automation_pending_executions
        SET status = 'cancelled', context = '{}'::jsonb
        WHERE automation_id = p_automation AND contact_id = p_contact
          AND resume_after_step_id = p_step AND status = 'pending'
        RETURNING log_id
    )
    SELECT array_agg(log_id) INTO v_replaced FROM replaced WHERE log_id IS NOT NULL;
    UPDATE public.automation_logs
      SET status = 'partial', error_message = 'replaced by a newer wait for the same contact'
      WHERE id = ANY (v_replaced) AND id IS DISTINCT FROM p_log;
  END IF;

  INSERT INTO public.automation_pending_executions (
    automation_id, account_id, user_id, contact_id, log_id,
    parent_step_id, branch, next_step_position, resume_after_step_id, stop_at_step_id, context, run_at, status
  ) VALUES (
    p_automation, v_automation.account_id, v_automation.user_id, p_contact, p_log,
    v_step.parent_step_id, v_step.branch, v_step.position + 1, p_step, p_stop_at, coalesce(p_context, '{}'::jsonb),
    now() + make_interval(secs => p_delay_seconds), 'pending'
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Toma la siguiente espera vencida, o una cuya reserva caducó. Devuelve la
-- fila como estaba antes de tomarla: `status = ’running’` significa que
-- alguien la dejó a medias.
CREATE OR REPLACE FUNCTION public.claim_automation_wait(p_token uuid, p_stale_seconds double precision DEFAULT 900)
RETURNS SETOF public.automation_pending_executions
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_row public.automation_pending_executions;
BEGIN
  LOOP
    SELECT * INTO v_row FROM public.automation_pending_executions p
      WHERE (p.status = 'pending' AND p.run_at <= now())
         OR (p.status = 'running' AND coalesce(p.claimed_at, p.run_at) < now() - make_interval(secs => p_stale_seconds))
      ORDER BY p.run_at
      LIMIT 1
      FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN; END IF;

    -- Dos fichas unidas pueden traer cada una su espera: vale la más nueva.
    IF v_row.status = 'pending' AND EXISTS (
      SELECT FROM public.automation_pending_executions newer
      WHERE newer.contact_id = v_row.contact_id AND newer.automation_id = v_row.automation_id
        AND newer.resume_after_step_id = v_row.resume_after_step_id
        AND newer.status = 'pending' AND (newer.created_at, newer.id) > (v_row.created_at, v_row.id)
    ) THEN
      UPDATE public.automation_pending_executions
        SET status = 'cancelled', context = '{}'::jsonb WHERE id = v_row.id;
      UPDATE public.automation_logs
        SET status = 'partial', error_message = 'replaced by a newer wait for the same contact'
        WHERE id = v_row.log_id;
      CONTINUE;
    END IF;

    UPDATE public.automation_pending_executions
      SET status = 'running', claim_token = p_token, claimed_at = now(), attempts = attempts + 1
      WHERE id = v_row.id;
    RETURN NEXT v_row;
    RETURN;
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 3 y 4. Historial y quién guardó
-- ------------------------------------------------------------

ALTER TABLE public.automation_logs DROP CONSTRAINT IF EXISTS automation_logs_status_check;
ALTER TABLE public.automation_logs ADD CONSTRAINT automation_logs_status_check
  CHECK (status IN ('running', 'success', 'partial', 'failed'));
CREATE INDEX IF NOT EXISTS idx_automation_logs_running
  ON public.automation_logs (created_at) WHERE status = 'running';

-- Un mensaje entrante puede atenderse dos veces si el proceso muere a medias:
-- cada automatización lo toma una sola vez.
ALTER TABLE public.automation_logs ADD COLUMN IF NOT EXISTS source_id text;
COMMENT ON COLUMN public.automation_logs.source_id IS
  'Qué la disparó, p. ej. el id del mensaje entrante. Nulo: sin control de repetición.';
CREATE UNIQUE INDEX IF NOT EXISTS automation_logs_one_per_source
  ON public.automation_logs (automation_id, source_id) WHERE source_id IS NOT NULL;

ALTER TABLE public.automations
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.automations.updated_by IS
  'Quién guardó los pasos por última vez; sus permisos son los que se comprueban. Nulo: quien la creó.';

-- ------------------------------------------------------------
-- 5. Flujos
-- ------------------------------------------------------------

ALTER TABLE public.flow_runs
  ADD COLUMN IF NOT EXISTS lease_token uuid,
  ADD COLUMN IF NOT EXISTS lease_until timestamptz;
COMMENT ON COLUMN public.flow_runs.lease_token IS
  'Quien atiende un mensaje del cliente reserva la ejecución; el siguiente espera a que termine.';

-- Reserva la ejecución si nadie la tiene. Devuelve la fila ya reservada.
CREATE OR REPLACE FUNCTION public.claim_flow_run(p_run uuid, p_token uuid, p_lease_seconds double precision DEFAULT 60)
RETURNS SETOF public.flow_runs
LANGUAGE sql
SET search_path = ''
AS $$
  UPDATE public.flow_runs
    SET lease_token = p_token, lease_until = now() + make_interval(secs => p_lease_seconds)
    WHERE id = p_run AND status = 'active' AND (lease_until IS NULL OR lease_until < now())
    RETURNING *;
$$;

-- Deja escrito a qué nodo se pasa, antes de que el nodo haga nada. Devuelve
-- false si la reserva ya es de otro o la ejecución terminó.
CREATE OR REPLACE FUNCTION public.enter_flow_node(
  p_run uuid, p_token uuid, p_node text, p_lease_seconds double precision DEFAULT 60
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.flow_runs
    SET current_node_key = p_node, last_advanced_at = clock_timestamp(),
        lease_until = now() + make_interval(secs => p_lease_seconds)
    WHERE id = p_run AND lease_token = p_token AND status = 'active';
  RETURN FOUND;
END;
$$;

-- Cierra las ejecuciones sin respuesta pasado el plazo de su flujo (24 h si no
-- dice otro). Sin argumentos, todas; con contacto, solo las suyas.
CREATE OR REPLACE FUNCTION public.expire_flow_runs(p_account uuid DEFAULT NULL, p_contact uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  WITH due AS (
    SELECT r.id, limits.hours, extract(epoch FROM now() - r.last_advanced_at) / 3600 AS age
    FROM public.flow_runs r
    JOIN public.flows f ON f.id = r.flow_id
    CROSS JOIN LATERAL (
      SELECT CASE WHEN jsonb_typeof(f.fallback_policy -> 'on_timeout_hours') = 'number'
                   AND (f.fallback_policy ->> 'on_timeout_hours')::double precision > 0
        THEN (f.fallback_policy ->> 'on_timeout_hours')::double precision ELSE 24 END AS hours
    ) limits
    WHERE r.status = 'active'
      AND (p_account IS NULL OR r.account_id = p_account)
      AND (p_contact IS NULL OR r.contact_id = p_contact)
      AND extract(epoch FROM now() - r.last_advanced_at) / 3600 >= limits.hours
      AND (r.lease_until IS NULL OR r.lease_until < now())
    FOR UPDATE OF r SKIP LOCKED
  ), closed AS (
    UPDATE public.flow_runs r
      SET status = 'timed_out', ended_at = now(), end_reason = 'stale_sweep', lease_token = NULL, lease_until = NULL
      FROM due WHERE r.id = due.id
      RETURNING r.id, due.hours, due.age
  )
  INSERT INTO public.flow_run_events (flow_run_id, event_type, payload)
    SELECT id, 'timeout', jsonb_build_object('age_hours', round(age::numeric, 1), 'policy_hours', hours) FROM closed;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- Guarda un flujo y, si vienen, sustituye sus nodos: todo o nada.
-- Devuelve saved, not_found, o changed si el flujo cambió de estado desde que
-- se validó.
CREATE OR REPLACE FUNCTION public.save_flow(
  p_flow uuid, p_account uuid, p_expected_status text, p_patch jsonb, p_nodes jsonb DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_flow public.flows;
BEGIN
  SELECT * INTO v_flow FROM public.flows WHERE id = p_flow AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_flow.status <> p_expected_status THEN RETURN 'changed'; END IF;

  UPDATE public.flows SET
    name = CASE WHEN p_patch ? 'name' THEN p_patch ->> 'name' ELSE name END,
    description = CASE WHEN p_patch ? 'description' THEN p_patch ->> 'description' ELSE description END,
    trigger_type = CASE WHEN p_patch ? 'trigger_type' THEN p_patch ->> 'trigger_type' ELSE trigger_type END,
    trigger_config = CASE WHEN p_patch ? 'trigger_config' THEN p_patch -> 'trigger_config' ELSE trigger_config END,
    entry_node_id = CASE WHEN p_patch ? 'entry_node_id' THEN p_patch ->> 'entry_node_id' ELSE entry_node_id END,
    fallback_policy = CASE WHEN p_patch ? 'fallback_policy' THEN p_patch -> 'fallback_policy' ELSE fallback_policy END,
    updated_at = now()
  WHERE id = p_flow;

  IF p_nodes IS NOT NULL THEN
    DELETE FROM public.flow_nodes WHERE flow_id = p_flow;
    -- `created_at` conserva el orden en que el editor las envió.
    INSERT INTO public.flow_nodes (flow_id, node_key, node_type, config, position_x, position_y, created_at)
    SELECT p_flow, node.value ->> 'node_key', node.value ->> 'node_type', coalesce(node.value -> 'config', '{}'::jsonb),
           coalesce(round((node.value ->> 'position_x')::numeric)::integer, 0),
           coalesce(round((node.value ->> 'position_y')::numeric)::integer, 0),
           now() + make_interval(secs => node.ordinality / 1000000.0)
    FROM jsonb_array_elements(p_nodes) WITH ORDINALITY AS node(value, ordinality);
  END IF;
  RETURN 'saved';
END;
$$;

-- ------------------------------------------------------------
-- 6. Borrado de un contacto
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.clear_contact_engine_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.automation_pending_executions
    SET status = CASE WHEN status IN ('pending', 'running') THEN 'cancelled' ELSE status END,
        context = '{}'::jsonb
    WHERE contact_id = OLD.id;
  UPDATE public.flow_runs
    SET vars = '{}'::jsonb,
        ended_at = CASE WHEN status = 'active' THEN now() ELSE ended_at END,
        end_reason = CASE WHEN status = 'active' THEN 'contact_deleted' ELSE end_reason END,
        status = CASE WHEN status = 'active' THEN 'failed' ELSE status END
    WHERE contact_id = OLD.id;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_contact_engine_state() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS clear_contact_engine_state ON public.contacts;
CREATE TRIGGER clear_contact_engine_state
  BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.clear_contact_engine_state();

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.schedule_automation_wait(uuid, uuid, uuid, uuid, jsonb, double precision, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_automation_wait(uuid, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_flow_run(uuid, uuid, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enter_flow_node(uuid, uuid, text, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_flow_runs(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_flow(uuid, uuid, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_automation_wait(uuid, uuid, uuid, uuid, jsonb, double precision, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_automation_wait(uuid, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_flow_run(uuid, uuid, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.enter_flow_node(uuid, uuid, text, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_flow_runs(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_flow(uuid, uuid, text, jsonb, jsonb) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('080', 'supabase/migrations/080_engine_integrity.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  081_operations.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 081_operations
--
-- Lo que hace falta para operar la instalación sin mirar dentro del servidor:
--
--   1. cron_heartbeats    cuándo corrió cada tarea y cómo terminó.
--   2. audit_log          quién cambió roles, accesos y credenciales.
--   3. purge_technical_records  plazos de registros y contextos técnicos.
--   4. operations_snapshot      una lectura para la salud y las alertas.
--
-- Solo añade objetos. La aplicación desplegada antes sigue igual: las filas
-- de auditoría que cause no llevan autor cuando escribe con la clave de
-- servicio. Idempotente.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Latidos (OBS-004)
-- ------------------------------------------------------------

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.cron_heartbeats (
  name text PRIMARY KEY CHECK (name ~ '^[a-z][a-z0-9-]{1,39}$'),
  last_run_at timestamptz NOT NULL,
  last_ok_at timestamptz,
  consecutive_failures integer NOT NULL DEFAULT 0,
  processed integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  duration_ms integer NOT NULL DEFAULT 0,
  oldest_pending_at timestamptz
);
COMMENT ON TABLE public.cron_heartbeats IS
  'Ultima ejecucion de cada tarea programada. Una fila por tarea; el historial esta en los registros del servidor.';

ALTER TABLE public.cron_heartbeats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cron_heartbeats FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.cron_heartbeats TO service_role;

CREATE OR REPLACE FUNCTION public.record_cron_run(
  p_name text, p_ok boolean, p_processed integer, p_failed integer,
  p_duration_ms integer, p_oldest_pending_at timestamptz DEFAULT NULL
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.cron_heartbeats AS h
    (name, last_run_at, last_ok_at, consecutive_failures, processed, failed, duration_ms, oldest_pending_at)
  VALUES (p_name, now(), CASE WHEN p_ok THEN now() END, CASE WHEN p_ok THEN 0 ELSE 1 END,
    p_processed, p_failed, p_duration_ms, p_oldest_pending_at)
  ON CONFLICT (name) DO UPDATE SET
    last_run_at = excluded.last_run_at,
    last_ok_at = coalesce(excluded.last_ok_at, h.last_ok_at),
    consecutive_failures = CASE WHEN p_ok THEN 0 ELSE h.consecutive_failures + 1 END,
    processed = excluded.processed,
    failed = excluded.failed,
    duration_ms = excluded.duration_ms,
    oldest_pending_at = excluded.oldest_pending_at;
$$;
REVOKE ALL ON FUNCTION public.record_cron_run(text, boolean, integer, integer, integer, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_cron_run(text, boolean, integer, integer, integer, timestamptz)
  TO service_role;

-- ------------------------------------------------------------
-- 2. Auditoría (OBS-006)
--
-- La escriben los disparadores, en la misma transacción que el cambio: no
-- depende de que cada ruta se acuerde. Guarda nombres de columnas sensibles,
-- nunca su valor. Nadie puede modificarla por la API.
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.audit_log (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  -- Sin clave foránea: el autor debe seguir constando si se borra su usuario.
  actor_user_id uuid,
  actor_name text,
  action text NOT NULL CHECK (action ~ '^[a-z_]+\.[a-z_]+$'),
  target_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN public.audit_log.actor_user_id IS
  'NULL: un proceso del sistema, o SQL ejecutado a mano.';
CREATE INDEX IF NOT EXISTS audit_log_account_created ON public.audit_log (account_id, created_at DESC);

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audit_log FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.audit_log TO authenticated, service_role;
DROP POLICY IF EXISTS audit_log_select ON public.audit_log;
CREATE POLICY audit_log_select ON public.audit_log FOR SELECT TO authenticated
  USING (public.is_account_member(account_id, 'owner'));

-- Quién actúa. Con sesión, su usuario. Con la clave de servicio, el que el
-- servidor declara en `x-wacrm-actor` después de haber autorizado la petición;
-- esa cabecera no se mira en ningún otro caso.
CREATE OR REPLACE FUNCTION public.audit_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_declared text;
BEGIN
  IF auth.uid() IS NOT NULL THEN RETURN auth.uid(); END IF;
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RETURN NULL; END IF;
  v_declared := nullif(current_setting('request.headers', true), '')::json ->> 'x-wacrm-actor';
  IF v_declared ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN RETURN v_declared::uuid; END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_actor() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.write_audit(
  p_account uuid, p_action text, p_target text, p_details jsonb, p_actor uuid DEFAULT NULL
) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.audit_log (account_id, actor_user_id, actor_name, action, target_id, details)
  SELECT a.id, w.id, (SELECT coalesce(nullif(p.full_name, ''), p.email) FROM public.profiles p WHERE p.user_id = w.id),
    p_action, p_target, coalesce(p_details, '{}'::jsonb)
  -- Al borrar una empresa sus filas caen en cascada: ya no hay dónde anotar.
  FROM public.accounts a, (SELECT coalesce(p_actor, public.audit_actor()) AS id) w
  WHERE a.id = p_account;
$$;
REVOKE ALL ON FUNCTION public.write_audit(uuid, text, text, jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Para lo que no cambia ninguna fila, como una exportación.
CREATE OR REPLACE FUNCTION public.record_audit_event(
  p_account uuid, p_actor uuid, p_action text, p_details jsonb DEFAULT '{}'::jsonb
) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.write_audit(p_account, p_action, NULL, p_details, p_actor);
$$;
REVOKE ALL ON FUNCTION public.record_audit_event(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_audit_event(uuid, uuid, text, jsonb) TO service_role;

-- audit_row(sujeto, columnas visibles, columnas secretas). De las secretas se
-- anota que cambiaron. Una actualización que no toca ninguna no deja fila.
CREATE OR REPLACE FUNCTION public.audit_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_old jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  v_new jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) ELSE '{}'::jsonb END;
  v_row jsonb := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  v_visible text[] := string_to_array(TG_ARGV[1], ',');
  v_secret text[] := string_to_array(TG_ARGV[2], ',');
  v_details jsonb := '{}'::jsonb;
  v_secrets text[];
BEGIN
  SELECT coalesce(jsonb_object_agg(c, CASE TG_OP
      WHEN 'UPDATE' THEN jsonb_build_object('from', v_old -> c, 'to', v_new -> c)
      ELSE v_row -> c END), '{}'::jsonb)
  INTO v_details
  FROM unnest(v_visible) c
  WHERE TG_OP <> 'UPDATE' OR v_old -> c IS DISTINCT FROM v_new -> c;

  SELECT array_agg(c ORDER BY c) INTO v_secrets
  FROM unnest(v_secret) c
  WHERE v_old ->> c IS DISTINCT FROM v_new ->> c;
  IF TG_OP = 'UPDATE' AND v_details = '{}'::jsonb AND v_secrets IS NULL THEN RETURN NULL; END IF;
  IF TG_OP <> 'DELETE' AND v_secrets IS NOT NULL THEN
    v_details := v_details || jsonb_build_object('secrets_changed', to_jsonb(v_secrets));
    -- El primer envío tras actualizar la aplicación vuelve a cifrar los valores
    -- antiguos: puede ser eso y no una credencial nueva.
    IF EXISTS (SELECT 1 FROM unnest(v_secrets) c WHERE v_old ->> c ~ '^[0-9a-f]+:[0-9a-f]+$') THEN
      v_details := v_details || '{"previous_cipher": "legacy"}'::jsonb;
    END IF;
  END IF;

  PERFORM public.write_audit((v_row ->> 'account_id')::uuid,
    TG_ARGV[0] || '.' || CASE TG_OP WHEN 'INSERT' THEN 'created' WHEN 'UPDATE' THEN 'updated' ELSE 'deleted' END,
    v_row ->> 'id', v_details);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_row() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.audit_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.write_audit(OLD.account_id, 'member.deleted', OLD.user_id::text,
      jsonb_build_object('role', OLD.account_role));
  ELSIF NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    PERFORM public.write_audit(OLD.account_id, 'member.removed', OLD.user_id::text,
      jsonb_build_object('role', OLD.account_role));
    -- La empresa personal que recibe a quien sale no es un alta.
    IF NEW.account_role <> 'owner' THEN
      PERFORM public.write_audit(NEW.account_id, 'member.joined', NEW.user_id::text,
        jsonb_build_object('role', NEW.account_role));
    END IF;
  ELSIF NEW.account_role IS DISTINCT FROM OLD.account_role THEN
    PERFORM public.write_audit(NEW.account_id, 'member.role_changed', NEW.user_id::text,
      jsonb_build_object('from', OLD.account_role, 'to', NEW.account_role));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_membership() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.audit_ownership() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.write_audit(NEW.id, 'account.ownership_transferred', NEW.owner_user_id::text,
    jsonb_build_object('from', OLD.owner_user_id, 'to', NEW.owner_user_id));
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_ownership() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER audit_membership AFTER UPDATE OF account_id, account_role OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.audit_membership();
CREATE OR REPLACE TRIGGER audit_ownership AFTER UPDATE OF owner_user_id ON public.accounts
  FOR EACH ROW WHEN (OLD.owner_user_id IS DISTINCT FROM NEW.owner_user_id) EXECUTE FUNCTION public.audit_ownership();
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE OR UPDATE OF allowed ON public.workspace_role_permissions
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('permission', 'role,permission,allowed', '');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE ON public.account_invitations
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('invitation', 'role,expires_at', '');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE OR UPDATE OF revoked_at, scopes, key_hash ON public.api_keys
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('api_key', 'name,key_prefix,scopes,revoked_at', 'key_hash');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE
  OR UPDATE OF phone_number_id, waba_id, access_token, meta_app_id, meta_app_secret_encrypted ON public.whatsapp_config
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('whatsapp', 'phone_number_id,waba_id,meta_app_id',
    'access_token,meta_app_secret_encrypted');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE
  OR UPDATE OF provider, model, is_active, auto_reply_enabled, api_key, embeddings_api_key ON public.ai_configs
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('ai_config', 'provider,model,is_active,auto_reply_enabled',
    'api_key,embeddings_api_key');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE OR UPDATE OF access_token_encrypted, external_id ON public.ad_accounts
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('ad_account', 'platform,external_id,name', 'access_token_encrypted');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE OR UPDATE OF url, secret, events ON public.webhook_endpoints
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('webhook', 'events', 'url,secret');
CREATE OR REPLACE TRIGGER audit_change AFTER DELETE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('conversation', 'contact_id', '');

-- ------------------------------------------------------------
-- 3. Plazos (PRIV-007, DB-004, D-4)
--
-- 90 días para registros y contextos técnicos. Los mensajes no se tocan. Un
-- lote por llamada: devuelve cuántas filas trató y el cron repite hasta que
-- sean menos que el lote.
-- ------------------------------------------------------------

-- Borrar un historial busca sus esperas: sin índice, recorre la tabla entera
-- por cada fila borrada.
CREATE INDEX IF NOT EXISTS idx_automation_pending_log
  ON public.automation_pending_executions (log_id);

CREATE OR REPLACE FUNCTION public.purge_technical_records(p_kind text, p_limit integer DEFAULT 1000)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_before timestamptz := now() - interval '90 days';
  v_count integer;
BEGIN
  CASE p_kind
  WHEN 'automation_pending_executions' THEN
    DELETE FROM public.automation_pending_executions WHERE id IN (
      SELECT id FROM public.automation_pending_executions
      WHERE status IN ('done', 'failed', 'cancelled') AND run_at < v_before LIMIT p_limit);
  WHEN 'automation_logs' THEN
    DELETE FROM public.automation_logs WHERE id IN (
      SELECT l.id FROM public.automation_logs l
      WHERE l.created_at < v_before
        -- Una espera larga sigue necesitando su historial.
        AND NOT EXISTS (SELECT 1 FROM public.automation_pending_executions e
          WHERE e.log_id = l.id AND e.status IN ('pending', 'running')) LIMIT p_limit);
  WHEN 'flow_run_events' THEN
    DELETE FROM public.flow_run_events WHERE id IN (
      SELECT e.id FROM public.flow_run_events e JOIN public.flow_runs r ON r.id = e.flow_run_id
      WHERE e.created_at < v_before AND r.status <> 'active' LIMIT p_limit);
  WHEN 'flow_run_vars' THEN
    -- La ejecución se conserva para las cifras; lo que escribió el cliente, no.
    UPDATE public.flow_runs SET vars = '{}'::jsonb WHERE id IN (
      SELECT id FROM public.flow_runs
      WHERE status <> 'active' AND vars <> '{}'::jsonb AND last_advanced_at < v_before LIMIT p_limit);
  WHEN 'notifications' THEN
    DELETE FROM public.notifications WHERE id IN (
      SELECT id FROM public.notifications WHERE created_at < v_before LIMIT p_limit);
  WHEN 'ai_reply_dispatches' THEN
    DELETE FROM public.ai_reply_dispatches WHERE id IN (
      SELECT id FROM public.ai_reply_dispatches WHERE created_at < v_before LIMIT p_limit);
  WHEN 'ai_conversation_state_events' THEN
    DELETE FROM public.ai_conversation_state_events WHERE id IN (
      SELECT id FROM public.ai_conversation_state_events WHERE created_at < v_before LIMIT p_limit);
  WHEN 'call_sdp' THEN
    -- Descripción técnica de la llamada, con direcciones de red.
    UPDATE public.call_sessions SET offer_sdp = '', answer_sdp = NULL, outgoing_sdp_answer = NULL WHERE id IN (
      SELECT id FROM public.call_sessions
      WHERE status IN ('ended', 'rejected', 'failed') AND created_at < v_before
        AND (offer_sdp <> '' OR answer_sdp IS NOT NULL OR outgoing_sdp_answer IS NOT NULL) LIMIT p_limit);
  WHEN 'pending_message_statuses' THEN
    -- Mismo plazo que la 075, también para empresas que ya no reciben estados.
    DELETE FROM public.pending_message_statuses WHERE (account_id, wamid) IN (
      SELECT account_id, wamid FROM public.pending_message_statuses
      WHERE received_at < now() - interval '1 day' LIMIT p_limit);
  WHEN 'background_jobs' THEN
    -- Cola de la 078, que puede no estar. Lo pendiente o en curso no se toca.
    IF to_regclass('public.background_jobs') IS NULL THEN RETURN 0; END IF;
    DELETE FROM public.background_jobs WHERE id IN (
      SELECT id FROM public.background_jobs
      WHERE (status = 'done' AND finished_at < now() - interval '7 days')
         OR (status = 'failed' AND finished_at < now() - interval '30 days') LIMIT p_limit);
  WHEN 'send_requests' THEN
    -- Claves de repetición de la 079, que puede no estar. Sin contenido.
    IF to_regclass('public.send_requests') IS NULL THEN RETURN 0; END IF;
    DELETE FROM public.send_requests WHERE id IN (
      SELECT id FROM public.send_requests WHERE created_at < now() - interval '7 days' LIMIT p_limit);
  WHEN 'ai_usage_log' THEN
    -- Consumo, sin contenido de clientes: 13 meses, para comparar con el año anterior.
    DELETE FROM public.ai_usage_log WHERE id IN (
      SELECT id FROM public.ai_usage_log WHERE created_at < now() - interval '13 months' LIMIT p_limit);
  WHEN 'audit_log' THEN
    DELETE FROM public.audit_log WHERE id IN (
      SELECT id FROM public.audit_log WHERE created_at < now() - interval '2 years' LIMIT p_limit);
  ELSE
    RAISE EXCEPTION 'Unknown record kind: %', p_kind USING ERRCODE = '22023';
  END CASE;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.purge_technical_records(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_technical_records(text, integer) TO service_role;

-- ------------------------------------------------------------
-- 4. Estado de la instalación (OPS-005, OPS-007, OPS-008, AUTHZ-012)
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.operations_snapshot() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'now', now(),
    'schema', (SELECT coalesce(jsonb_agg(version ORDER BY version), '[]'::jsonb) FROM public.schema_release),
    'crons', (SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.name), '[]'::jsonb) FROM public.cron_heartbeats h),
    -- Misma pregunta que la fila «cierre de credenciales» de check-applied.sql.
    'compat_bridge_open',
      has_column_privilege('authenticated', 'public.ai_configs', 'api_key', 'SELECT')
      OR has_column_privilege('authenticated', 'public.ad_accounts', 'access_token_encrypted', 'SELECT')
      OR has_column_privilege('authenticated', 'public.call_sessions', 'offer_sdp', 'SELECT')
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname = 'public'
        AND tablename = 'whatsapp_config' AND policyname = 'whatsapp_config_select_compat'),
    'waits_due', (SELECT jsonb_build_object('count', count(*), 'oldest', min(run_at))
      FROM public.automation_pending_executions WHERE status = 'pending' AND run_at <= now()),
    'summaries_due', (SELECT jsonb_build_object('count', count(*), 'oldest', min(available_at))
      FROM public.ai_summary_jobs WHERE available_at <= now())
  );
$$;
REVOKE ALL ON FUNCTION public.operations_snapshot() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.operations_snapshot() TO service_role;

-- ------------------------------------------------------------
-- 5. Anuncios abandonados (COV-007): en empresas con varias cuentas, los
-- intentos se gastaron preguntando solo a una. Vuelven a empezar.
-- ------------------------------------------------------------

UPDATE public.ad_entities e SET attempts = 0, last_attempt_at = NULL
WHERE e.campaign_id IS NULL AND e.attempts > 0
  AND (SELECT count(*) FROM public.ad_accounts a WHERE a.account_id = e.account_id AND a.platform = 'meta') > 1;

INSERT INTO public.schema_release (version, bundle)
VALUES ('081', 'supabase/migrations/081_operations.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  082_policies_once_per_query.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 082_policies_once_per_query
--
-- Mismas reglas de acceso, preguntadas una vez por consulta (DB-001).
--
-- Las políticas llamaban a `is_account_member(account_id, …)` y a
-- `has_account_permission(account_id, …)` en cada fila. Ahora comparan la
-- empresa de la fila con `(SELECT member_account(…))` o
-- `(SELECT permitted_account(…))`, que Postgres calcula una sola vez y con lo
-- que además puede usar los índices por empresa. Equivale porque una persona
-- pertenece a una sola empresa: `profiles.user_id` es único.
--
--   1. Las `*_modify` (FOR ALL) pasan a crear, editar y borrar por separado.
--      Para leer sobraban: piden más rol que la política de lectura.
--   2. En las tablas hijas la comparación va dentro del EXISTS sobre su padre.
--   3. `auth.uid()` también va en un SELECT.
--   4. Guardar los pasos de una automatización los sustituye en una
--      transacción.
--
-- No cambian: las de Storage, que se preguntan por un objeto cada vez;
-- `account_invitations`, que depende del rol de cada invitación; y
-- `call_message_read`, que solo mira los mensajes de llamada.
--
-- CUÁNDO: DESPUÉS de desplegar, en un momento tranquilo. Necesita la 081 y
-- cierra un instante casi todas las tablas. No espera con ninguna cerrada: si
-- alguna está en uso las suelta todas y reintenta durante unos 10 s. Si no lo
-- consigue, falla sin cambiar nada; basta con repetir. Dura un par de
-- segundos. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

DO $$
DECLARE
  v_tables text := (
    SELECT string_agg(DISTINCT format('%I.%I', schemaname, tablename), ', ')
    FROM pg_catalog.pg_policies WHERE schemaname = 'public'
  );
BEGIN
  FOR attempt IN 1..50 LOOP
    BEGIN
      EXECUTE format('LOCK TABLE %s IN ACCESS EXCLUSIVE MODE NOWAIT', v_tables);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      PERFORM pg_catalog.pg_sleep(0.2);
    END;
  END LOOP;
  RAISE EXCEPTION '082: hay tablas en uso; no se ha cambiado nada'
    USING HINT = 'Repetir en un momento más tranquilo. Si se repite, buscar en pg_stat_activity un autovacuum o una consulta larga.';
END;
$$;

-- La empresa de quien pregunta, si su rol llega a `min_role`. Misma regla que
-- `is_account_member`, sin depender de la fila.
CREATE OR REPLACE FUNCTION public.member_account(min_role public.account_role_enum DEFAULT 'viewer')
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.account_id FROM public.profiles p
  WHERE p.user_id = auth.uid()
    AND public.account_role_rank(p.account_role) >= public.account_role_rank(min_role);
$$;
REVOKE ALL ON FUNCTION public.member_account(public.account_role_enum) FROM PUBLIC;
-- `anon` también: las políticas sin rol se evalúan para una petición sin sesión.
GRANT EXECUTE ON FUNCTION public.member_account(public.account_role_enum) TO anon, authenticated, service_role;

-- ------------------------------------------------------------
-- Políticas, por tabla
-- ------------------------------------------------------------

-- accounts
ALTER POLICY accounts_select ON public.accounts USING (id = (SELECT public.member_account()));
ALTER POLICY accounts_update ON public.accounts
  USING (id = (SELECT public.member_account('admin')))
  WITH CHECK (id = (SELECT public.member_account('admin')));

-- ad_accounts
ALTER POLICY ad_accounts_delete ON public.ad_accounts USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY ad_accounts_insert ON public.ad_accounts WITH CHECK (account_id = (SELECT public.member_account('owner')));
ALTER POLICY ad_accounts_select ON public.ad_accounts USING (account_id = (SELECT public.member_account()));
ALTER POLICY ad_accounts_update ON public.ad_accounts USING (account_id = (SELECT public.member_account('owner')));

-- ad_campaigns
ALTER POLICY ad_campaigns_delete ON public.ad_campaigns USING (account_id = (SELECT public.member_account('admin')) AND is_manual);
ALTER POLICY ad_campaigns_insert ON public.ad_campaigns WITH CHECK (account_id = (SELECT public.member_account('admin')) AND is_manual);
ALTER POLICY ad_campaigns_select ON public.ad_campaigns USING (account_id = (SELECT public.member_account()));
ALTER POLICY ad_campaigns_update ON public.ad_campaigns USING (account_id = (SELECT public.member_account('admin')));

-- ad_entities
ALTER POLICY ad_entities_select ON public.ad_entities USING (account_id = (SELECT public.member_account()));

-- ad_metrics_daily
ALTER POLICY ad_metrics_daily_delete ON public.ad_metrics_daily USING (account_id = (SELECT public.member_account('admin')) AND origin = 'manual');
ALTER POLICY ad_metrics_daily_insert ON public.ad_metrics_daily
  WITH CHECK (account_id = (SELECT public.member_account('admin')) AND origin = 'manual');
ALTER POLICY ad_metrics_daily_select ON public.ad_metrics_daily USING (account_id = (SELECT public.member_account()));
ALTER POLICY ad_metrics_daily_update ON public.ad_metrics_daily
  USING (account_id = (SELECT public.member_account('admin')) AND origin = 'manual')
  WITH CHECK (account_id = (SELECT public.member_account('admin')) AND origin = 'manual');

-- ai_configs
ALTER POLICY ai_configs_delete ON public.ai_configs USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_configs_insert ON public.ai_configs WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_configs_select ON public.ai_configs USING (account_id = (SELECT public.member_account()));
ALTER POLICY ai_configs_update ON public.ai_configs USING (account_id = (SELECT public.member_account('admin')));

-- ai_contact_memory
ALTER POLICY ai_contact_memory_read ON public.ai_contact_memory
  USING (account_id = (SELECT public.permitted_account('contacts.read')) AND value IS NOT NULL AND expires_at > now());

-- ai_conversation_state_events
ALTER POLICY ai_conversation_state_events_select ON public.ai_conversation_state_events
  USING (account_id = (SELECT public.permitted_account('conversations.read'))
    AND EXISTS (SELECT 1 FROM public.conversations c
      WHERE c.id = ai_conversation_state_events.conversation_id AND c.account_id = ai_conversation_state_events.account_id));

-- ai_conversation_summaries
ALTER POLICY ai_conversation_summaries_select ON public.ai_conversation_summaries
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = ai_conversation_summaries.conversation_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_read ON public.ai_conversation_summaries
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = ai_conversation_summaries.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.read'))));

-- ai_knowledge_chunks
ALTER POLICY ai_knowledge_chunks_delete ON public.ai_knowledge_chunks USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_knowledge_chunks_insert ON public.ai_knowledge_chunks WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_knowledge_chunks_select ON public.ai_knowledge_chunks USING (account_id = (SELECT public.member_account()));
ALTER POLICY ai_knowledge_chunks_update ON public.ai_knowledge_chunks USING (account_id = (SELECT public.member_account('admin')));

-- ai_knowledge_documents
ALTER POLICY ai_knowledge_documents_delete ON public.ai_knowledge_documents USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_knowledge_documents_insert ON public.ai_knowledge_documents WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_knowledge_documents_select ON public.ai_knowledge_documents USING (account_id = (SELECT public.member_account()));
ALTER POLICY ai_knowledge_documents_update ON public.ai_knowledge_documents USING (account_id = (SELECT public.member_account('admin')));

-- ai_learning_proposals
ALTER POLICY ai_learning_proposals_read ON public.ai_learning_proposals
  USING (account_id = (SELECT public.permitted_account('learning.approve'))
    OR (proposed_by = (SELECT auth.uid()) AND account_id = (SELECT public.permitted_account('learning.propose'))));

-- ai_usage_log
ALTER POLICY ai_usage_log_select ON public.ai_usage_log USING (account_id = (SELECT public.member_account('admin')));

-- api_keys
ALTER POLICY api_keys_delete ON public.api_keys USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY api_keys_insert ON public.api_keys WITH CHECK (account_id = (SELECT public.member_account('owner')));
ALTER POLICY api_keys_select ON public.api_keys USING (account_id = (SELECT public.member_account()));
ALTER POLICY api_keys_update ON public.api_keys USING (account_id = (SELECT public.member_account('owner')));

-- attribution_events
ALTER POLICY attribution_events_select ON public.attribution_events USING (account_id = (SELECT public.member_account()));

-- audit_log
ALTER POLICY audit_log_select ON public.audit_log USING (account_id = (SELECT public.member_account('owner')));

-- automation_logs
ALTER POLICY automation_logs_select ON public.automation_logs USING (account_id = (SELECT public.member_account()));

-- automation_steps
DROP POLICY IF EXISTS automation_steps_modify ON public.automation_steps;
DROP POLICY IF EXISTS automation_steps_insert ON public.automation_steps;
DROP POLICY IF EXISTS automation_steps_update ON public.automation_steps;
DROP POLICY IF EXISTS automation_steps_delete ON public.automation_steps;
CREATE POLICY automation_steps_insert ON public.automation_steps FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id AND a.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY automation_steps_update ON public.automation_steps FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id AND a.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY automation_steps_delete ON public.automation_steps FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id AND a.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY automation_steps_select ON public.automation_steps
  USING (EXISTS (SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id AND a.account_id = (SELECT public.member_account())));

-- automations
ALTER POLICY automations_delete ON public.automations USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY automations_insert ON public.automations WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY automations_select ON public.automations USING (account_id = (SELECT public.member_account()));
ALTER POLICY automations_update ON public.automations USING (account_id = (SELECT public.member_account('agent')));

-- broadcast_recipients
DROP POLICY IF EXISTS broadcast_recipients_modify ON public.broadcast_recipients;
DROP POLICY IF EXISTS broadcast_recipients_insert ON public.broadcast_recipients;
DROP POLICY IF EXISTS broadcast_recipients_update ON public.broadcast_recipients;
DROP POLICY IF EXISTS broadcast_recipients_delete ON public.broadcast_recipients;
CREATE POLICY broadcast_recipients_insert ON public.broadcast_recipients FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY broadcast_recipients_update ON public.broadcast_recipients FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY broadcast_recipients_delete ON public.broadcast_recipients FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.member_account('admin'))));
ALTER POLICY broadcast_recipients_select ON public.broadcast_recipients
  USING (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_read ON public.broadcast_recipients
  USING (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.permitted_account('contacts.read'))));

-- broadcast_settings
ALTER POLICY broadcast_settings_select ON public.broadcast_settings USING (account_id = (SELECT public.member_account()));

-- broadcasts
ALTER POLICY broadcasts_delete ON public.broadcasts USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY broadcasts_insert ON public.broadcasts WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY broadcasts_select ON public.broadcasts USING (account_id = (SELECT public.member_account()));
ALTER POLICY broadcasts_update ON public.broadcasts USING (account_id = (SELECT public.member_account('admin')));

-- call_sessions
ALTER POLICY call_sessions_select ON public.call_sessions
  USING (account_id = (SELECT public.permitted_account('calls.read_team'))
    OR (account_id = (SELECT public.permitted_account('calls.read_own')) AND answered_by = (SELECT auth.uid()))
    OR (account_id = (SELECT public.permitted_account('calls.control')) AND (SELECT auth.uid()) = ANY (ring_user_ids)));

-- contact_custom_values
DROP POLICY IF EXISTS contact_custom_values_modify ON public.contact_custom_values;
DROP POLICY IF EXISTS contact_custom_values_insert ON public.contact_custom_values;
DROP POLICY IF EXISTS contact_custom_values_update ON public.contact_custom_values;
DROP POLICY IF EXISTS contact_custom_values_delete ON public.contact_custom_values;
CREATE POLICY contact_custom_values_insert ON public.contact_custom_values FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY contact_custom_values_update ON public.contact_custom_values FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY contact_custom_values_delete ON public.contact_custom_values FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY contact_custom_values_select ON public.contact_custom_values
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.contact_custom_values
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))));
ALTER POLICY workspace_insert ON public.contact_custom_values
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.read')) AND c.account_id = (SELECT public.permitted_account('contacts.write'))));
ALTER POLICY workspace_read ON public.contact_custom_values
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.read'))));
ALTER POLICY workspace_update ON public.contact_custom_values
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))));

-- contact_notes
ALTER POLICY contact_notes_delete ON public.contact_notes USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY contact_notes_insert ON public.contact_notes WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY contact_notes_select ON public.contact_notes USING (account_id = (SELECT public.member_account()));
ALTER POLICY contact_notes_update ON public.contact_notes USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY workspace_delete ON public.contact_notes USING (account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_insert ON public.contact_notes
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.read')) AND account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_update ON public.contact_notes
  USING (account_id = (SELECT public.permitted_account('contacts.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.write')));

-- contact_tags
DROP POLICY IF EXISTS contact_tags_modify ON public.contact_tags;
DROP POLICY IF EXISTS contact_tags_insert ON public.contact_tags;
DROP POLICY IF EXISTS contact_tags_update ON public.contact_tags;
DROP POLICY IF EXISTS contact_tags_delete ON public.contact_tags;
CREATE POLICY contact_tags_insert ON public.contact_tags FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY contact_tags_update ON public.contact_tags FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY contact_tags_delete ON public.contact_tags FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY contact_tags_select ON public.contact_tags
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.contact_tags
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))));
ALTER POLICY workspace_insert ON public.contact_tags
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.read')) AND c.account_id = (SELECT public.permitted_account('contacts.write'))));
ALTER POLICY workspace_read ON public.contact_tags
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.read'))));
ALTER POLICY workspace_update ON public.contact_tags
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))));

-- contact_tasks
ALTER POLICY contact_tasks_delete ON public.contact_tasks
  USING (account_id = (SELECT public.member_account())
    AND (created_by = (SELECT auth.uid()) OR account_id = (SELECT public.member_account('admin'))));
ALTER POLICY contact_tasks_insert ON public.contact_tasks
  WITH CHECK (account_id = (SELECT public.permitted_account('conversations.write')) AND created_by = (SELECT auth.uid())
    AND call_session_id IS NULL AND assigned_user_id IS NULL
    AND EXISTS (SELECT 1 FROM public.contacts c WHERE c.id = contact_tasks.contact_id AND c.account_id = contact_tasks.account_id)
    AND (conversation_id IS NULL OR EXISTS (SELECT 1 FROM public.conversations c
      WHERE c.id = contact_tasks.conversation_id AND c.account_id = contact_tasks.account_id AND c.contact_id = contact_tasks.contact_id)));
ALTER POLICY contact_tasks_select ON public.contact_tasks USING (account_id = (SELECT public.member_account()));
ALTER POLICY contact_tasks_update ON public.contact_tasks
  USING (account_id = (SELECT public.permitted_account('conversations.write'))
    AND (created_by = (SELECT auth.uid()) OR assigned_user_id = (SELECT auth.uid())
      OR account_id = (SELECT public.member_account('admin'))
      OR (call_session_id IS NOT NULL AND assigned_user_id IS NULL)));
ALTER POLICY workspace_delete ON public.contact_tasks USING (account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_insert ON public.contact_tasks
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.read')) AND account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_update ON public.contact_tasks
  USING (account_id = (SELECT public.permitted_account('contacts.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.write')));

-- contacts
ALTER POLICY contacts_delete ON public.contacts USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY contacts_insert ON public.contacts WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY contacts_select ON public.contacts USING (account_id = (SELECT public.member_account()));
ALTER POLICY contacts_update ON public.contacts USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY workspace_delete ON public.contacts USING (account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_insert ON public.contacts
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.read')) AND account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_update ON public.contacts
  USING (account_id = (SELECT public.permitted_account('contacts.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.write')));

-- conversations
ALTER POLICY conversations_delete ON public.conversations USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY conversations_insert ON public.conversations WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY conversations_select ON public.conversations USING (account_id = (SELECT public.member_account()));
ALTER POLICY conversations_update ON public.conversations USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY workspace_delete ON public.conversations USING (account_id = (SELECT public.permitted_account('conversations.write')));
ALTER POLICY workspace_insert ON public.conversations
  WITH CHECK (account_id = (SELECT public.permitted_account('conversations.read')) AND account_id = (SELECT public.permitted_account('conversations.write')));
ALTER POLICY workspace_update ON public.conversations
  USING (account_id = (SELECT public.permitted_account('conversations.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('conversations.write')));

-- custom_fields
ALTER POLICY custom_fields_delete ON public.custom_fields USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY custom_fields_insert ON public.custom_fields WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY custom_fields_select ON public.custom_fields USING (account_id = (SELECT public.member_account()));
ALTER POLICY custom_fields_update ON public.custom_fields USING (account_id = (SELECT public.member_account('admin')));

-- deals
ALTER POLICY deals_delete ON public.deals USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY deals_insert ON public.deals WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY deals_select ON public.deals USING (account_id = (SELECT public.member_account()));
ALTER POLICY deals_update ON public.deals USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY workspace_delete ON public.deals USING (account_id = (SELECT public.permitted_account('pipeline.write')));
ALTER POLICY workspace_insert ON public.deals
  WITH CHECK (account_id = (SELECT public.permitted_account('pipeline.read')) AND account_id = (SELECT public.permitted_account('pipeline.write')));
ALTER POLICY workspace_update ON public.deals
  USING (account_id = (SELECT public.permitted_account('pipeline.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('pipeline.write')));

-- flow_nodes
DROP POLICY IF EXISTS flow_nodes_modify ON public.flow_nodes;
DROP POLICY IF EXISTS flow_nodes_insert ON public.flow_nodes;
DROP POLICY IF EXISTS flow_nodes_update ON public.flow_nodes;
DROP POLICY IF EXISTS flow_nodes_delete ON public.flow_nodes;
CREATE POLICY flow_nodes_insert ON public.flow_nodes FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND f.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY flow_nodes_update ON public.flow_nodes FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND f.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY flow_nodes_delete ON public.flow_nodes FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND f.account_id = (SELECT public.member_account('admin'))));
ALTER POLICY flow_nodes_select ON public.flow_nodes
  USING (EXISTS (SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND f.account_id = (SELECT public.member_account())));

-- flow_run_events
ALTER POLICY flow_run_events_select ON public.flow_run_events
  USING (EXISTS (SELECT 1 FROM public.flow_runs r
    WHERE r.id = flow_run_events.flow_run_id AND r.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_read ON public.flow_run_events
  USING (EXISTS (SELECT 1 FROM public.flow_runs r
    WHERE r.id = flow_run_events.flow_run_id AND r.account_id = (SELECT public.permitted_account('conversations.read'))));

-- flow_runs
ALTER POLICY flow_runs_select ON public.flow_runs USING (account_id = (SELECT public.member_account()));

-- flows
ALTER POLICY flows_delete ON public.flows USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY flows_insert ON public.flows WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY flows_select ON public.flows USING (account_id = (SELECT public.member_account()));
ALTER POLICY flows_update ON public.flows USING (account_id = (SELECT public.member_account('admin')));

-- member_presence
ALTER POLICY member_presence_select ON public.member_presence USING (account_id = (SELECT public.member_account()));

-- message_reactions
DROP POLICY IF EXISTS message_reactions_modify ON public.message_reactions;
DROP POLICY IF EXISTS message_reactions_insert ON public.message_reactions;
DROP POLICY IF EXISTS message_reactions_update ON public.message_reactions;
DROP POLICY IF EXISTS message_reactions_delete ON public.message_reactions;
CREATE POLICY message_reactions_insert ON public.message_reactions FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY message_reactions_update ON public.message_reactions FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY message_reactions_delete ON public.message_reactions FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY message_reactions_select ON public.message_reactions
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.message_reactions
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))));
ALTER POLICY workspace_insert ON public.message_reactions
  WITH CHECK (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.read')) AND c.account_id = (SELECT public.permitted_account('conversations.write'))));
ALTER POLICY workspace_read ON public.message_reactions
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.read'))));
ALTER POLICY workspace_update ON public.message_reactions
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))));

-- message_templates
ALTER POLICY message_templates_delete ON public.message_templates USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY message_templates_insert ON public.message_templates WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY message_templates_select ON public.message_templates USING (account_id = (SELECT public.member_account()));
ALTER POLICY message_templates_update ON public.message_templates USING (account_id = (SELECT public.member_account('admin')));

-- messages
DROP POLICY IF EXISTS messages_modify ON public.messages;
DROP POLICY IF EXISTS messages_insert ON public.messages;
DROP POLICY IF EXISTS messages_update ON public.messages;
DROP POLICY IF EXISTS messages_delete ON public.messages;
CREATE POLICY messages_insert ON public.messages FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY messages_update ON public.messages FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY messages_delete ON public.messages FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY messages_select ON public.messages
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.messages
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))));
ALTER POLICY workspace_insert ON public.messages
  WITH CHECK (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.read')) AND c.account_id = (SELECT public.permitted_account('conversations.write'))));
ALTER POLICY workspace_update ON public.messages
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))));

-- notifications
ALTER POLICY notifications_select ON public.notifications USING (user_id = (SELECT auth.uid()));
ALTER POLICY notifications_update ON public.notifications
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
ALTER POLICY workspace_notification_read ON public.notifications
  USING (account_id = (SELECT public.member_account()) AND CASE
    WHEN type IN ('conversation_assigned', 'ai_handoff', 'incoming_message') THEN account_id = (SELECT public.permitted_account('conversations.read'))
    WHEN type = 'deal_assigned' THEN account_id = (SELECT public.permitted_account('pipeline.read'))
    WHEN type = 'missed_call' THEN account_id = (SELECT public.permitted_account('calls.control'))
    WHEN type = 'task_due' THEN account_id = (SELECT public.permitted_account('contacts.read'))
    ELSE true END);

-- pipeline_stages
DROP POLICY IF EXISTS pipeline_stages_modify ON public.pipeline_stages;
DROP POLICY IF EXISTS pipeline_stages_insert ON public.pipeline_stages;
DROP POLICY IF EXISTS pipeline_stages_update ON public.pipeline_stages;
DROP POLICY IF EXISTS pipeline_stages_delete ON public.pipeline_stages;
CREATE POLICY pipeline_stages_insert ON public.pipeline_stages FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY pipeline_stages_update ON public.pipeline_stages FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY pipeline_stages_delete ON public.pipeline_stages FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.member_account('admin'))));
ALTER POLICY pipeline_stages_select ON public.pipeline_stages
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.pipeline_stages
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.write'))));
ALTER POLICY workspace_insert ON public.pipeline_stages
  WITH CHECK (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.read')) AND p.account_id = (SELECT public.permitted_account('pipeline.write'))));
ALTER POLICY workspace_read ON public.pipeline_stages
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.read'))));
ALTER POLICY workspace_update ON public.pipeline_stages
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.write'))));

-- pipelines
ALTER POLICY pipelines_delete ON public.pipelines USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY pipelines_insert ON public.pipelines WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY pipelines_select ON public.pipelines USING (account_id = (SELECT public.member_account()));
ALTER POLICY pipelines_update ON public.pipelines USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY workspace_delete ON public.pipelines USING (account_id = (SELECT public.permitted_account('pipeline.write')));
ALTER POLICY workspace_insert ON public.pipelines
  WITH CHECK (account_id = (SELECT public.permitted_account('pipeline.read')) AND account_id = (SELECT public.permitted_account('pipeline.write')));
ALTER POLICY workspace_update ON public.pipelines
  USING (account_id = (SELECT public.permitted_account('pipeline.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('pipeline.write')));

-- profiles
ALTER POLICY profiles_select ON public.profiles
  USING (user_id = (SELECT auth.uid()) OR account_id = (SELECT public.member_account()));
ALTER POLICY profiles_update ON public.profiles
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
ALTER POLICY workspace_member_read ON public.profiles
  USING (user_id = (SELECT auth.uid()) OR account_id = (SELECT public.permitted_account('members.read')));

-- quick_replies
ALTER POLICY quick_replies_delete ON public.quick_replies USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY quick_replies_insert ON public.quick_replies WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY quick_replies_select ON public.quick_replies USING (account_id = (SELECT public.member_account()));
ALTER POLICY quick_replies_update ON public.quick_replies USING (account_id = (SELECT public.member_account('agent')));

-- tags
ALTER POLICY tags_delete ON public.tags USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY tags_insert ON public.tags WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY tags_select ON public.tags USING (account_id = (SELECT public.member_account()));
ALTER POLICY tags_update ON public.tags USING (account_id = (SELECT public.member_account('admin')));

-- tracked_links
ALTER POLICY tracked_links_delete ON public.tracked_links USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY tracked_links_insert ON public.tracked_links WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY tracked_links_select ON public.tracked_links USING (account_id = (SELECT public.member_account()));
ALTER POLICY tracked_links_update ON public.tracked_links USING (account_id = (SELECT public.member_account('admin')));

-- webhook_endpoints
ALTER POLICY webhook_endpoints_delete ON public.webhook_endpoints USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY webhook_endpoints_insert ON public.webhook_endpoints WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY webhook_endpoints_select ON public.webhook_endpoints USING (account_id = (SELECT public.member_account()));
ALTER POLICY webhook_endpoints_update ON public.webhook_endpoints USING (account_id = (SELECT public.member_account('admin')));

-- whatsapp_config
ALTER POLICY whatsapp_config_delete ON public.whatsapp_config USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY whatsapp_config_insert ON public.whatsapp_config WITH CHECK (account_id = (SELECT public.member_account('owner')));
ALTER POLICY whatsapp_config_select ON public.whatsapp_config USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY whatsapp_config_update ON public.whatsapp_config USING (account_id = (SELECT public.member_account('owner')));

-- ------------------------------------------------------------
-- Pasos de una automatización
-- ------------------------------------------------------------

-- Sustituye todos los pasos, o ninguno si uno no es válido. La aplicación
-- funciona sin ella: si falta, borra e inserta en dos llamadas.
CREATE OR REPLACE FUNCTION public.replace_automation_steps(p_automation uuid, p_steps jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- Dos guardados a la vez van uno detrás de otro.
  PERFORM 1 FROM public.automations WHERE id = p_automation FOR UPDATE;
  DELETE FROM public.automation_steps WHERE automation_id = p_automation;
  INSERT INTO public.automation_steps (id, automation_id, parent_step_id, branch, step_type, step_config, position)
  SELECT s.id, p_automation, s.parent_step_id, s.branch, s.step_type, s.step_config, s.position
  FROM jsonb_to_recordset(p_steps)
    AS s(id uuid, parent_step_id uuid, branch text, step_type text, step_config jsonb, position integer);
END;
$$;
REVOKE ALL ON FUNCTION public.replace_automation_steps(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_automation_steps(uuid, jsonb) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('082', 'supabase/migrations/082_policies_once_per_query.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  083_list_and_reference_indexes.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 083_list_and_reference_indexes
--
--   1. Índices con el orden de las listas: hilo, bandeja, contactos y panel
--      (DB-002). Sin ellos cada página lee y ordena la tabla entera.
--   2. Índices de las columnas que apuntan a un contacto, una conversación o
--      un mensaje, que se recorren al entrar un mensaje y al borrar (DB-003).
--   3. Fuera seis índices que son el principio de otro (DB-007).
--   4. Una reacción la escribe solo su autor (REACTIONS-OWNER).
--
-- CUÁNDO: ANTES de desplegar, y antes de la 082. Las versiones anteriores de
-- la aplicación funcionan igual. Idempotente.
--
-- EN UNA INSTALACIÓN CON DATOS no ejecutar este archivo (DB-006): crear un
-- índice impide escribir en la tabla mientras dura, y aquí todos comparten
-- transacción. Ejecutar sus sentencias de una en una, fuera de transacción y
-- con CONCURRENTLY (`CREATE INDEX CONCURRENTLY IF NOT EXISTS …`, `DROP INDEX
-- CONCURRENTLY IF EXISTS …`); comprobar que ninguno quedó inválido
-- (`SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid`) y, al
-- final, este archivo, que entonces solo añade el punto 4 y lo registra. Con
-- la base vacía, tal cual.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- Con un índice a medias, `IF NOT EXISTS` lo daría por bueno.
DO $$
DECLARE v_invalid text;
BEGIN
  SELECT string_agg(i.indexrelid::regclass::text, ', ') INTO v_invalid
  FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
  WHERE c.relnamespace = 'public'::regnamespace AND NOT i.indisvalid;
  IF v_invalid IS NOT NULL THEN
    RAISE EXCEPTION '083: índices a medias: %', v_invalid USING HINT = 'DROP INDEX CONCURRENTLY y crearlos otra vez.';
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 1. Orden de las listas
-- ------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_messages_conversation_recent ON public.messages (conversation_id, created_at DESC, id DESC);
-- Panel: lo último y lo de los últimos días, sin recorrer el histórico.
CREATE INDEX IF NOT EXISTS idx_messages_created ON public.messages (created_at);
CREATE INDEX IF NOT EXISTS idx_contacts_account_recent ON public.contacts (account_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_account_recent ON public.conversations (account_id, last_message_at DESC NULLS LAST, id DESC);
CREATE INDEX IF NOT EXISTS idx_automation_logs_account_recent ON public.automation_logs (account_id, created_at DESC);

-- ------------------------------------------------------------
-- 2. Referencias
-- ------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_contact ON public.broadcast_recipients (contact_id);
CREATE INDEX IF NOT EXISTS idx_deals_contact ON public.deals (contact_id);
CREATE INDEX IF NOT EXISTS idx_notifications_contact ON public.notifications (contact_id);
CREATE INDEX IF NOT EXISTS idx_notifications_conversation ON public.notifications (conversation_id);
CREATE INDEX IF NOT EXISTS idx_contact_notes_contact ON public.contact_notes (contact_id);
CREATE INDEX IF NOT EXISTS idx_automation_logs_contact ON public.automation_logs (contact_id);
-- Al borrar una conversación se busca aquí por cada uno de sus mensajes.
CREATE INDEX IF NOT EXISTS idx_flow_runs_last_prompt ON public.flow_runs (last_prompt_message_id) WHERE last_prompt_message_id IS NOT NULL;

-- ------------------------------------------------------------
-- 3. Repetidos. Entre paréntesis, los que hacen su trabajo.
-- ------------------------------------------------------------

-- (idx_messages_summary_conversation, idx_messages_conversation_recent)
DROP INDEX IF EXISTS public.idx_messages_conversation;
-- (idx_contacts_account_source, idx_contacts_account_recent)
DROP INDEX IF EXISTS public.idx_contacts_account;
-- (idx_conversations_ai_summary_scan, idx_conversations_account_recent)
DROP INDEX IF EXISTS public.idx_conversations_account;
-- (contact_tags_contact_id_tag_id_key)
DROP INDEX IF EXISTS public.idx_contact_tags_contact;
-- (idx_broadcast_recipients_broadcast_status)
DROP INDEX IF EXISTS public.idx_broadcast_recipients_broadcast;
-- (idx_automation_logs_account_recent)
DROP INDEX IF EXISTS public.idx_automation_logs_account;

-- ------------------------------------------------------------
-- 4. Reacciones: cada persona, las suyas. Las del cliente las guarda el
--    servidor al recibirlas de WhatsApp. Se suma a las reglas de empresa y de
--    permisos, y leerlas no cambia.
-- ------------------------------------------------------------

DROP POLICY IF EXISTS own_reaction_insert ON public.message_reactions;
CREATE POLICY own_reaction_insert ON public.message_reactions AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (actor_type = 'agent' AND actor_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS own_reaction_update ON public.message_reactions;
CREATE POLICY own_reaction_update ON public.message_reactions AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (actor_type = 'agent' AND actor_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS own_reaction_delete ON public.message_reactions;
CREATE POLICY own_reaction_delete ON public.message_reactions AS RESTRICTIVE FOR DELETE TO authenticated
  USING (actor_type = 'agent' AND actor_id = (SELECT auth.uid()));

INSERT INTO public.schema_release (version, bundle)
VALUES ('083', 'supabase/migrations/083_list_and_reference_indexes.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  084_reports_and_inbox.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 084_reports_and_inbox
--
--   1. Cifras del panel, embudos, anuncios y consumo de IA, sumadas en la
--      base, por moneda y con la zona horaria de la empresa.
--   2. Bandeja: un pulso con lo que cambió, la búsqueda y los filtros por
--      páginas, y los conteos de las colas.
--   3. Reparto de negocios con la carga completa.
--
-- Todas son SECURITY INVOKER: cada persona obtiene lo que sus permisos le
-- dejan leer fila a fila, ni más ni menos. Las que devuelven jsonb lo hacen
-- para no depender del límite de filas de la API.
--
-- Se aplica ANTES de desplegar. Solo añade funciones: la aplicación anterior
-- no las llama y sigue igual. Necesita la 080. Idempotente. Ejecutar en una
-- transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Informes
-- ------------------------------------------------------------

-- Empresa de quien pregunta, con su zona horaria y el inicio de su día.
CREATE OR REPLACE FUNCTION public.report_scope(
  OUT account_id uuid, OUT time_zone text, OUT today timestamp
) LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT a.id, a.timezone, date_trunc('day', now() AT TIME ZONE a.timezone)
  FROM public.profiles p JOIN public.accounts a ON a.id = p.account_id
  WHERE p.user_id = (SELECT auth.uid());
$$;

-- `deals.currency` no tiene restricción: ’usd’ y ’ USD’ son la misma moneda.
CREATE OR REPLACE FUNCTION public.currency_code(p_currency text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT coalesce(nullif(upper(btrim(p_currency)), ''), 'USD');
$$;

CREATE OR REPLACE FUNCTION public.dashboard_metrics() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT s.account_id,
      s.today AT TIME ZONE s.time_zone AS today,
      (s.today - interval '1 day') AT TIME ZONE s.time_zone AS yesterday
    FROM public.report_scope() s
  ), chats AS (
    SELECT count(*) AS open,
      count(*) FILTER (WHERE c.created_at >= me.today) AS new_today,
      count(*) FILTER (WHERE c.created_at >= me.yesterday AND c.created_at < me.today) AS new_yesterday
    FROM me JOIN public.conversations c ON c.account_id = me.account_id AND c.status = 'open'
  ), people AS (
    SELECT count(*) FILTER (WHERE k.created_at >= me.today) AS today,
      count(*) FILTER (WHERE k.created_at < me.today) AS yesterday
    FROM me JOIN public.contacts k ON k.account_id = me.account_id AND k.created_at >= me.yesterday
  ), sent AS (
    SELECT count(*) FILTER (WHERE m.created_at >= (SELECT today FROM me)) AS today,
      count(*) FILTER (WHERE m.created_at < (SELECT today FROM me)) AS yesterday
    FROM public.messages m
    WHERE m.sender_type = 'agent' AND m.created_at >= (SELECT yesterday FROM me)
  ), money AS (
    SELECT public.currency_code(d.currency) AS currency, count(*) AS deals, sum(d.value) AS value
    FROM me JOIN public.deals d ON d.account_id = me.account_id AND d.status = 'open'
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'open_conversations', chats.open,
    'new_conversations_today', chats.new_today,
    'new_conversations_yesterday', chats.new_yesterday,
    'contacts_today', people.today,
    'contacts_yesterday', people.yesterday,
    'messages_today', sent.today,
    'messages_yesterday', sent.yesterday,
    'open_deals', (SELECT coalesce(jsonb_agg(to_jsonb(money) ORDER BY deals DESC, currency), '[]'::jsonb) FROM money)
  ) FROM chats, people, sent;
$$;

-- Mensajes por día de la empresa, con los días sin actividad a cero.
CREATE OR REPLACE FUNCTION public.dashboard_message_series(p_days integer) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT s.time_zone, s.today,
      (s.today - make_interval(days => least(greatest(p_days, 1), 366) - 1)) AS first_day
    FROM public.report_scope() s
  ), counted AS (
    SELECT (m.created_at AT TIME ZONE (SELECT time_zone FROM me))::date AS day,
      count(*) FILTER (WHERE m.sender_type = 'customer') AS incoming,
      count(*) FILTER (WHERE m.sender_type <> 'customer') AS outgoing
    FROM public.messages m
    WHERE m.created_at >= (SELECT first_day AT TIME ZONE time_zone FROM me)
    GROUP BY 1
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'day', d.day::date, 'incoming', coalesce(c.incoming, 0), 'outgoing', coalesce(c.outgoing, 0)
  ) ORDER BY d.day), '[]'::jsonb)
  FROM me CROSS JOIN LATERAL generate_series(me.first_day, me.today, interval '1 day') AS d(day)
  LEFT JOIN counted c ON c.day = d.day::date;
$$;

-- Negocios abiertos por etapa y moneda, en el orden de las etapas.
CREATE OR REPLACE FUNCTION public.dashboard_open_deals() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH totals AS (
    SELECT d.stage_id, public.currency_code(d.currency) AS currency, count(*) AS deals, sum(d.value) AS value
    FROM public.deals d
    WHERE d.account_id = (SELECT account_id FROM public.report_scope()) AND d.status = 'open'
    GROUP BY 1, 2
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'name', s.name, 'color', s.color, 'currency', t.currency, 'deals', t.deals, 'value', t.value
  ) ORDER BY s.position, s.id, t.currency), '[]'::jsonb)
  FROM totals t JOIN public.pipeline_stages s ON s.id = t.stage_id;
$$;

-- Minutos entre el primer mensaje sin contestar de un cliente y la respuesta
-- siguiente, en los últimos 14 días. Varios mensajes seguidos cuentan una vez.
CREATE OR REPLACE FUNCTION public.dashboard_response_time() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (SELECT * FROM public.report_scope()),
  recent AS (
    SELECT m.conversation_id, m.created_at, m.id, m.sender_type = 'customer' AS inbound,
      lag(m.sender_type = 'customer') OVER thread AS previous
    FROM public.messages m
    WHERE m.created_at >= (SELECT (today - interval '13 days') AT TIME ZONE time_zone FROM me)
    WINDOW thread AS (PARTITION BY m.conversation_id ORDER BY m.created_at, m.id)
  ), turns AS (
    SELECT inbound, created_at,
      lead(created_at) OVER (PARTITION BY conversation_id ORDER BY created_at, id) AS answered_at
    FROM recent WHERE inbound IS DISTINCT FROM previous
  ), samples AS (
    SELECT t.created_at AT TIME ZONE me.time_zone AS asked,
      extract(epoch FROM t.answered_at - t.created_at)::double precision / 60 AS minutes,
      date_trunc('week', me.today) AS week
    FROM turns t CROSS JOIN me WHERE t.inbound AND t.answered_at IS NOT NULL
  ), days AS (
    SELECT extract(isodow FROM asked)::int - 1 AS dow, avg(minutes) AS minutes, count(*) AS samples
    FROM samples GROUP BY 1
  )
  SELECT jsonb_build_object(
    'days', (SELECT jsonb_agg(jsonb_build_object(
      'dow', n, 'minutes', days.minutes, 'samples', coalesce(days.samples, 0)) ORDER BY n)
      FROM generate_series(0, 6) n LEFT JOIN days ON days.dow = n),
    'this_week', (SELECT avg(minutes) FROM samples WHERE asked >= week),
    'last_week', (SELECT avg(minutes) FROM samples WHERE asked < week AND asked >= week - interval '7 days')
  );
$$;

-- Un embudo entero, sin repetir negocios: cada fila es una etapa, un
-- vendedor, un estado y una moneda. `closed_this_month` son los ganados o
-- perdidos desde el día 1 del mes de la empresa.
CREATE OR REPLACE FUNCTION public.pipeline_summary(p_pipeline_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT account_id, date_trunc('month', today) AT TIME ZONE time_zone AS month_start
    FROM public.report_scope()
  )
  SELECT coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb) FROM (
    SELECT d.stage_id, d.assigned_to, coalesce(d.status, 'open') AS status,
      public.currency_code(d.currency) AS currency,
      count(*) AS deals, sum(d.value) AS value,
      count(*) FILTER (WHERE d.status IN ('won', 'lost')
        AND coalesce(d.closed_at, d.updated_at, d.created_at) >= me.month_start) AS closed_this_month
    FROM me JOIN public.deals d ON d.account_id = me.account_id AND d.pipeline_id = p_pipeline_id
    GROUP BY 1, 2, 3, 4
  ) g;
$$;

-- Los negocios más recientes de cada etapa, para abrir el tablero.
CREATE OR REPLACE FUNCTION public.pipeline_board(
  p_pipeline_id uuid, p_assigned_to uuid DEFAULT NULL, p_per_stage integer DEFAULT 50
) RETURNS SETOF public.deals
LANGUAGE sql STABLE ROWS 250 SET search_path = '' AS $$
  SELECT d.* FROM public.pipeline_stages s
  CROSS JOIN LATERAL (
    SELECT * FROM public.deals d
    WHERE d.stage_id = s.id AND (p_assigned_to IS NULL OR d.assigned_to = p_assigned_to)
    ORDER BY d.created_at DESC, d.id DESC
    LIMIT least(greatest(p_per_stage, 1), 1000)
  ) d
  WHERE s.pipeline_id = p_pipeline_id;
$$;

-- Cada campaña con su gasto y sus ventas por moneda. El gasto va por días
-- del calendario de la empresa; contactos y ventas, por instante.
CREATE OR REPLACE FUNCTION public.campaign_report(p_since timestamptz, p_until timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT account_id, (p_since AT TIME ZONE time_zone)::date AS first_day, (p_until AT TIME ZONE time_zone)::date AS last_day
    FROM public.report_scope()
  ), spend AS (
    SELECT campaign_id, jsonb_agg(jsonb_build_object('currency', currency, 'value', spend) ORDER BY currency) AS spend,
      sum(impressions) AS impressions, sum(clicks) AS clicks, sum(messaging_started) AS messaging_started
    FROM (
      SELECT m.campaign_id, public.currency_code(m.currency) AS currency, sum(m.spend) AS spend,
        sum(m.impressions) AS impressions, sum(m.clicks) AS clicks, sum(m.messaging_started) AS messaging_started
      FROM me JOIN public.ad_metrics_daily m
        ON m.account_id = me.account_id AND m.date BETWEEN me.first_day AND me.last_day
      GROUP BY 1, 2
    ) by_currency GROUP BY campaign_id
  ), attributed AS MATERIALIZED (
    -- Una sola lectura de cada tabla: los permisos se comprueban fila a fila.
    SELECT k.id, k.source_campaign_id AS external_id, k.created_at
    FROM public.contacts k
    WHERE k.account_id = (SELECT account_id FROM me) AND k.source_campaign_id IS NOT NULL
  ), won AS MATERIALIZED (
    SELECT d.contact_id, public.currency_code(d.currency) AS currency, d.value
    FROM public.deals d
    WHERE d.account_id = (SELECT account_id FROM me) AND d.status = 'won' AND d.closed_at BETWEEN p_since AND p_until
  ), leads AS (
    SELECT external_id, count(*) AS leads FROM attributed
    WHERE created_at BETWEEN p_since AND p_until GROUP BY 1
  ), sales AS (
    SELECT external_id, sum(deals) AS deals,
      jsonb_agg(jsonb_build_object('currency', currency, 'value', value) ORDER BY currency) AS revenue
    FROM (
      SELECT a.external_id, won.currency, count(*) AS deals, sum(won.value) AS value
      FROM won JOIN attributed a ON a.id = won.contact_id
      GROUP BY 1, 2
    ) by_currency GROUP BY external_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'platform', coalesce(a.platform, 'other'),
    'effective_status', c.effective_status, 'currency', public.currency_code(c.currency), 'is_manual', c.is_manual,
    'spend', coalesce(spend.spend, '[]'::jsonb), 'impressions', coalesce(spend.impressions, 0),
    'clicks', coalesce(spend.clicks, 0), 'messaging_started', spend.messaging_started,
    'leads', coalesce(leads.leads, 0), 'deals_won', coalesce(sales.deals, 0),
    'revenue', coalesce(sales.revenue, '[]'::jsonb)
  ) ORDER BY c.name, c.id), '[]'::jsonb)
  FROM me JOIN public.ad_campaigns c ON c.account_id = me.account_id
  LEFT JOIN public.ad_accounts a ON a.id = c.ad_account_id
  LEFT JOIN spend ON spend.campaign_id = c.id
  LEFT JOIN leads ON leads.external_id = c.external_id
  LEFT JOIN sales ON sales.external_id = c.external_id;
$$;

CREATE OR REPLACE FUNCTION public.ai_usage_report(p_days integer) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT account_id, time_zone, today, today - make_interval(days => least(greatest(p_days, 1), 366) - 1) AS first_day
    FROM public.report_scope()
  ), grouped AS MATERIALIZED (
    SELECT (u.created_at AT TIME ZONE me.time_zone)::date AS day, u.mode, u.provider, u.model, count(*) AS calls,
      sum(u.prompt_tokens) AS prompt, sum(u.completion_tokens) AS completion, sum(u.total_tokens) AS tokens
    FROM me JOIN public.ai_usage_log u
      ON u.account_id = me.account_id AND u.created_at >= me.first_day AT TIME ZONE me.time_zone
    GROUP BY 1, 2, 3, 4
  )
  SELECT jsonb_build_object(
    'totals', (SELECT jsonb_build_object('calls', coalesce(sum(calls), 0), 'prompt_tokens', coalesce(sum(prompt), 0),
      'completion_tokens', coalesce(sum(completion), 0), 'total_tokens', coalesce(sum(tokens), 0)) FROM grouped),
    'by_mode', (SELECT jsonb_object_agg(m.mode, jsonb_build_object('calls', coalesce(g.calls, 0), 'tokens', coalesce(g.tokens, 0)))
      FROM unnest(ARRAY['auto_reply', 'draft', 'summary']) AS m(mode)
      LEFT JOIN (SELECT mode, sum(calls) AS calls, sum(tokens) AS tokens FROM grouped GROUP BY 1) g USING (mode)),
    'by_model', (SELECT coalesce(jsonb_agg(to_jsonb(g) ORDER BY tokens DESC, model, provider), '[]'::jsonb) FROM (
      SELECT model, provider, sum(calls) AS calls, sum(tokens) AS tokens FROM grouped GROUP BY 1, 2) g),
    'daily', (SELECT jsonb_agg(jsonb_build_object('date', d.day::date,
        'tokens', coalesce(g.tokens, 0), 'calls', coalesce(g.calls, 0)) ORDER BY d.day)
      FROM me CROSS JOIN LATERAL generate_series(me.first_day, me.today, interval '1 day') AS d(day)
      LEFT JOIN (SELECT day, sum(calls) AS calls, sum(tokens) AS tokens FROM grouped GROUP BY 1) g ON g.day = d.day::date)
  );
$$;

-- ------------------------------------------------------------
-- 2. Reparto: quien tiene menos negocios abiertos; a igualdad, el más antiguo.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.least_loaded_member(p_account_id uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p.id FROM public.profiles p
  LEFT JOIN (
    SELECT d.assigned_to, count(*) AS deals FROM public.deals d
    WHERE d.account_id = p_account_id AND d.status = 'open' AND d.assigned_to IS NOT NULL
    GROUP BY 1
  ) held ON held.assigned_to = p.id
  WHERE p.account_id = p_account_id
  ORDER BY coalesce(held.deals, 0), p.created_at, p.id
  LIMIT 1;
$$;

-- ------------------------------------------------------------
-- 3. Bandeja
-- ------------------------------------------------------------

-- Lo que una pestaña en reposo pregunta cada 15 s. Sin `p_since`, los chats
-- sin leer; con él, los que cambiaron desde entonces. `more` avisa de que no
-- caben y hay que releer la lista. `access` cambia con el rol o los permisos.
CREATE OR REPLACE FUNCTION public.inbox_pulse(p_since timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT p.account_id, p.user_id, p.account_role FROM public.profiles p WHERE p.user_id = (SELECT auth.uid())
  ), counted AS (
    SELECT count(*) AS total,
      count(*) FILTER (WHERE c.unread_count > 0) AS unread,
      count(*) FILTER (WHERE c.assigned_agent_id = (SELECT user_id FROM me)) AS mine,
      count(*) FILTER (WHERE c.assigned_agent_id IS NULL) AS unassigned,
      count(*) FILTER (WHERE c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled AND c.status = 'open') AS ai
    FROM public.conversations c WHERE c.account_id = (SELECT account_id FROM me)
  ), changed AS (
    SELECT c.id, c.unread_count, c.unread_revision, c.updated_at, c.last_inbox_message_id
    FROM public.conversations c
    WHERE c.account_id = (SELECT account_id FROM me)
      AND CASE WHEN p_since IS NULL THEN c.unread_count > 0 ELSE c.updated_at >= p_since END
    ORDER BY c.updated_at DESC, c.id LIMIT 501
  )
  SELECT jsonb_build_object(
    'at', now(),
    'unread', counted.unread,
    'queues', jsonb_build_object('all', counted.total, 'mine', counted.mine, 'unassigned', counted.unassigned,
      'ai', counted.ai, 'team', counted.total - counted.mine - counted.unassigned),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) FROM (SELECT * FROM changed LIMIT 500) r),
    'more', (SELECT count(*) > 500 FROM changed),
    'notifications', (SELECT count(*) FROM public.notifications n
      WHERE n.user_id = (SELECT user_id FROM me) AND n.read_at IS NULL),
    'ringing', (SELECT s.id FROM public.call_sessions s
      WHERE s.account_id = (SELECT account_id FROM me) AND s.status = 'ringing' AND s.expires_at > now()
        AND s.ring_user_ids @> ARRAY[(SELECT user_id FROM me)]
      ORDER BY s.expires_at LIMIT 1),
    'calls', EXISTS (SELECT FROM public.call_sessions s
      WHERE s.account_id = (SELECT account_id FROM me) AND s.expires_at > now() - interval '30 days'
        AND s.ring_user_ids @> ARRAY[(SELECT user_id FROM me)]),
    'access', (SELECT md5(concat_ws('|', me.account_id, me.account_role, (
      SELECT string_agg(granted, ',' ORDER BY granted) FROM public.get_workspace_permissions(me.account_id) AS granted)))
      FROM me)
  ) FROM counted;
$$;

-- Una página de la lista con los mismos filtros que la pantalla. El cursor es
-- la última fila recibida; sin `p_cursor_id`, desde el principio.
-- El plan se calcula con los filtros de cada llamada: de otro modo los que no
-- se usan impedirían aprovechar el índice del orden.
CREATE OR REPLACE FUNCTION public.inbox_page(
  p_status text DEFAULT 'all', p_queue text DEFAULT 'all', p_search text DEFAULT NULL,
  p_tag_ids uuid[] DEFAULT NULL, p_company text DEFAULT NULL, p_unreplied boolean DEFAULT false,
  p_oldest_first boolean DEFAULT false, p_cursor_at timestamptz DEFAULT NULL, p_cursor_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 100
) RETURNS SETOF public.conversations
LANGUAGE plpgsql STABLE ROWS 100 SET search_path = '' SET plan_cache_mode = 'force_custom_plan' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account uuid := (SELECT p.account_id FROM public.profiles p WHERE p.user_id = v_user);
  -- Lo escrito es texto: sus comodines se buscan tal cual.
  v_like text := '%' || regexp_replace(nullif(btrim(p_search), ''), '([\\%_])', '\\\1', 'g') || '%';
  v_limit integer := least(greatest(p_limit, 1), 500);
BEGIN
  IF p_oldest_first THEN
    RETURN QUERY SELECT c.* FROM public.conversations c
    WHERE c.account_id = v_account
      AND (p_cursor_id IS NULL
        OR (p_cursor_at IS NULL AND (c.last_message_at IS NOT NULL OR c.id > p_cursor_id))
        OR (p_cursor_at IS NOT NULL AND (c.last_message_at, c.id) > (p_cursor_at, p_cursor_id)))
      AND (p_status = 'all' OR (p_status = 'unread' AND c.unread_count > 0)
        OR (p_status = 'snoozed' AND c.status = 'pending' AND c.snoozed_until IS NOT NULL) OR c.status = p_status)
      AND (p_queue = 'all' OR (p_queue = 'mine' AND c.assigned_agent_id = v_user)
        OR (p_queue = 'unassigned' AND c.assigned_agent_id IS NULL)
        OR (p_queue = 'team' AND c.assigned_agent_id <> v_user)
        OR (p_queue = 'ai' AND c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled AND c.status = 'open'))
      AND (NOT p_unreplied OR c.last_inbox_sender = 'customer')
      AND (p_tag_ids IS NULL OR c.contact_id IN (SELECT t.contact_id FROM public.contact_tags t WHERE t.tag_id = ANY (p_tag_ids)))
      AND (p_company IS NULL OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND btrim(k.company) = p_company))
      AND (v_like IS NULL OR c.last_message_text ILIKE v_like OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND (k.name ILIKE v_like OR k.phone ILIKE v_like)))
    ORDER BY c.last_message_at NULLS FIRST, c.id LIMIT v_limit;
  ELSE
    RETURN QUERY SELECT c.* FROM public.conversations c
    WHERE c.account_id = v_account
      AND (p_cursor_id IS NULL
        OR (p_cursor_at IS NULL AND c.last_message_at IS NULL AND c.id < p_cursor_id)
        OR (p_cursor_at IS NOT NULL AND (c.last_message_at IS NULL OR (c.last_message_at, c.id) < (p_cursor_at, p_cursor_id))))
      AND (p_status = 'all' OR (p_status = 'unread' AND c.unread_count > 0)
        OR (p_status = 'snoozed' AND c.status = 'pending' AND c.snoozed_until IS NOT NULL) OR c.status = p_status)
      AND (p_queue = 'all' OR (p_queue = 'mine' AND c.assigned_agent_id = v_user)
        OR (p_queue = 'unassigned' AND c.assigned_agent_id IS NULL)
        OR (p_queue = 'team' AND c.assigned_agent_id <> v_user)
        OR (p_queue = 'ai' AND c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled AND c.status = 'open'))
      AND (NOT p_unreplied OR c.last_inbox_sender = 'customer')
      AND (p_tag_ids IS NULL OR c.contact_id IN (SELECT t.contact_id FROM public.contact_tags t WHERE t.tag_id = ANY (p_tag_ids)))
      AND (p_company IS NULL OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND btrim(k.company) = p_company))
      AND (v_like IS NULL OR c.last_message_text ILIKE v_like OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND (k.name ILIKE v_like OR k.phone ILIKE v_like)))
    ORDER BY c.last_message_at DESC NULLS LAST, c.id DESC LIMIT v_limit;
  END IF;
END;
$$;

-- Chats que cambiaron, o cuyo contacto o etiquetas nuevas cambiaron.
CREATE OR REPLACE FUNCTION public.inbox_changed(p_since timestamptz) RETURNS SETOF public.conversations
LANGUAGE sql STABLE ROWS 50 SET search_path = '' AS $$
  WITH me AS MATERIALIZED (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid()))
  SELECT c.* FROM public.conversations c
  WHERE c.account_id = (SELECT account_id FROM me) AND (
    c.updated_at >= p_since
    OR c.contact_id IN (SELECT k.id FROM public.contacts k
      WHERE k.account_id = (SELECT account_id FROM me) AND k.updated_at >= p_since)
    OR c.contact_id IN (SELECT t.contact_id FROM public.contact_tags t WHERE t.created_at >= p_since))
  ORDER BY c.updated_at DESC, c.id
  LIMIT 500;
$$;

-- Empresas de los contactos que tienen chat, para el filtro.
CREATE OR REPLACE FUNCTION public.inbox_companies() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(company ORDER BY company), '[]'::jsonb) FROM (
    SELECT DISTINCT btrim(k.company) AS company
    FROM public.contacts k JOIN public.conversations c ON c.contact_id = k.id
    WHERE k.account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid()))
      AND btrim(k.company) <> ''
    ORDER BY 1 LIMIT 1000
  ) named;
$$;

-- Etapa del negocio más reciente de cada contacto: { contacto: etapa }.
CREATE OR REPLACE FUNCTION public.contact_stages(p_contact_ids uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_object_agg(latest.contact_id, s.name), '{}'::jsonb) FROM (
    SELECT DISTINCT ON (d.contact_id) d.contact_id, d.stage_id
    FROM public.deals d
    WHERE d.account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid()))
      AND d.contact_id = ANY (p_contact_ids)
    ORDER BY d.contact_id, d.updated_at DESC, d.id
  ) latest JOIN public.pipeline_stages s ON s.id = latest.stage_id;
$$;

-- ------------------------------------------------------------
-- 4. Permisos de ejecución
-- ------------------------------------------------------------

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'report_scope()', 'currency_code(text)', 'dashboard_metrics()', 'dashboard_message_series(integer)',
    'dashboard_open_deals()', 'dashboard_response_time()', 'pipeline_summary(uuid)', 'pipeline_board(uuid, uuid, integer)',
    'campaign_report(timestamptz, timestamptz)', 'ai_usage_report(integer)', 'least_loaded_member(uuid)',
    'inbox_pulse(timestamptz)',
    'inbox_page(text, text, text, uuid[], text, boolean, boolean, timestamptz, uuid, integer)',
    'inbox_changed(timestamptz)', 'inbox_companies()', 'contact_stages(uuid[])'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;

-- La usan las automatizaciones, desde el servidor.
REVOKE EXECUTE ON FUNCTION public.least_loaded_member(uuid) FROM authenticated;

INSERT INTO public.schema_release (version, bundle)
VALUES ('084', 'supabase/migrations/084_reports_and_inbox.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  085_data_lifecycle.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 085_data_lifecycle
--
--   1. Borrar la cuenta de acceso de una persona no borra datos de la
--      empresa: `user_id` pasa a ser un autor que puede faltar.
--   2. Al borrar una conversación quedan anotados sus archivos, para que el
--      servidor los quite de Storage, y se descarta lo pendiente de ella.
--   3. Al borrar un contacto se vacía lo que las cascadas no alcanzan.
--
-- Se aplica ANTES de desplegar. La aplicación anterior sigue funcionando y ya
-- deja menos rastro al borrar; los archivos esperan en la cola a la nueva.
-- Necesita la 078, la 079 y la 080. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Autoría (PRIV-002)
--
-- Se conserva la cascada en lo que es de la persona: perfil, presencia,
-- horario, avisos y dispositivos.
-- ------------------------------------------------------------

DO $$
DECLARE
  v_table text;
  v_name text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'contacts', 'contact_notes', 'tags', 'custom_fields', 'conversations', 'whatsapp_config',
    'message_templates', 'quick_replies', 'pipelines', 'deals', 'broadcasts', 'automations',
    'automation_logs', 'automation_pending_executions', 'flows', 'flow_runs'
  ] LOOP
    SELECT c.conname INTO v_name
      FROM pg_catalog.pg_constraint c
      JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND c.conkey = ARRAY[a.attnum]
      WHERE c.conrelid = format('public.%I', v_table)::regclass AND c.contype = 'f'
        AND c.confrelid = 'auth.users'::regclass AND a.attname = 'user_id' AND c.confdeltype <> 'n';
    CONTINUE WHEN v_name IS NULL;
    EXECUTE format(
      'ALTER TABLE public.%1$I ALTER COLUMN user_id DROP NOT NULL, DROP CONSTRAINT %2$I,
         ADD CONSTRAINT %2$I FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL',
      v_table, v_name);
    EXECUTE format('COMMENT ON COLUMN public.%I.user_id IS %L', v_table,
      'Quién creó la fila. Nulo si su cuenta ya no existe. La empresa es account_id.');
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 2. Conversaciones (PRIV-003)
-- ------------------------------------------------------------

-- Ruta dentro de `chat-media`, tal como va en la URL, si el archivo está en
-- la carpeta de la empresa.
CREATE OR REPLACE FUNCTION public.chat_media_path(p_url text, p_account uuid)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT path FROM (SELECT substring(p_url FROM '/chat-media/([^?#]+)') AS path) AS found
  WHERE starts_with(path, 'account-' || p_account || '/');
$$;

-- De esas rutas, las que ya no usa nadie en la empresa.
CREATE OR REPLACE FUNCTION public.unused_chat_media(p_account uuid, p_paths text[])
RETURNS SETOF text
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  WITH sent AS (
    SELECT DISTINCT public.chat_media_path(m.media_url, p_account) AS path
    FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE c.account_id = p_account AND m.media_url LIKE '%/chat-media/%'
  ), configured AS (
    SELECT header_media_url AS value FROM public.message_templates WHERE account_id = p_account
    UNION ALL
    SELECT header_media_url FROM public.broadcasts WHERE account_id = p_account
    UNION ALL
    SELECT concat(content_text, interactive_payload) FROM public.quick_replies WHERE account_id = p_account
    UNION ALL
    SELECT s.step_config::text FROM public.automation_steps s
      JOIN public.automations a ON a.id = s.automation_id WHERE a.account_id = p_account
    UNION ALL
    SELECT n.config::text FROM public.flow_nodes n
      JOIN public.flows f ON f.id = n.flow_id WHERE f.account_id = p_account
    UNION ALL
    -- Enviado a otra persona y todavía sin guardar.
    SELECT payload ->> 'media_url' FROM public.background_jobs
      WHERE account_id = p_account AND kind = 'message.save' AND status <> 'done'
  )
  SELECT p.path FROM unnest(p_paths) AS p(path)
  WHERE NOT EXISTS (SELECT 1 FROM sent WHERE sent.path = p.path)
    AND NOT EXISTS (SELECT 1 FROM configured WHERE strpos(configured.value, p.path) > 0);
$$;

CREATE OR REPLACE FUNCTION public.release_conversation_data()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Si se borra la empresa entera, su cola se va con ella.
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = OLD.account_id) THEN RETURN OLD; END IF;

  DELETE FROM public.background_jobs
    WHERE account_id = OLD.account_id AND status <> 'done' AND strpos(payload::text, OLD.id::text) > 0;

  INSERT INTO public.background_jobs (account_id, kind, payload)
  SELECT OLD.account_id, 'storage.delete', jsonb_build_object('paths', jsonb_agg(path))
  FROM (
    SELECT path, (row_number() OVER (ORDER BY path) - 1) / 100 AS batch
    FROM (
      SELECT DISTINCT public.chat_media_path(media_url, OLD.account_id) AS path
      FROM public.messages WHERE conversation_id = OLD.id AND media_url IS NOT NULL
    ) AS files
    WHERE path IS NOT NULL
  ) AS batches
  GROUP BY batch;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER release_conversation_data
  BEFORE DELETE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.release_conversation_data();

-- ------------------------------------------------------------
-- 3. Contactos (PRIV-003)
-- ------------------------------------------------------------

-- El contenido de un trabajo sin lo que trae de una persona, conocida por su
-- teléfono o su identificador de WhatsApp. NULL si no era de nadie más.
CREATE OR REPLACE FUNCTION public.without_person(p_value jsonb, p_ids text[])
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_key text;
  v_item jsonb;
  v_rest jsonb;
  v_result jsonb;
BEGIN
  CASE jsonb_typeof(p_value)
  WHEN 'array' THEN
    v_result := '[]'::jsonb;
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_value) LOOP
      v_rest := public.without_person(v_item, p_ids);
      IF v_rest IS NOT NULL THEN v_result := v_result || jsonb_build_array(v_rest); END IF;
    END LOOP;
  WHEN 'object' THEN
    v_result := '{}'::jsonb;
    FOR v_key, v_item IN SELECT key, value FROM jsonb_each(p_value) LOOP
      IF v_key IN ('from', 'to', 'wa_id', 'recipient_id', 'from_user_id', 'user_id', 'recipient_user_id', 'previous_user_id') AND v_item #>> '{}' = ANY (p_ids) THEN
        RETURN NULL;
      END IF;
      v_rest := public.without_person(v_item, p_ids);
      IF v_rest IS NOT NULL THEN
        v_result := v_result || jsonb_build_object(v_key, v_rest);
      ELSIF v_key IN ('message', 'status') THEN
        RETURN NULL;
      END IF;
    END LOOP;
  ELSE
    v_result := p_value;
  END CASE;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_contact_traces()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text := nullif(OLD.phone_normalized, '');
  v_ids text[];
  v_job record;
  v_rest jsonb;
  v_text text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = OLD.account_id) THEN RETURN OLD; END IF;

  -- Al unir dos fichas, el número sigue siendo de la que queda.
  IF EXISTS (
    SELECT 1 FROM public.contacts
    WHERE account_id = OLD.account_id AND phone_normalized = v_phone AND id <> OLD.id
  ) THEN v_phone := NULL; END IF;
  -- `wa_user_id`: quien escribe sin mostrar su número. La columna puede no estar.
  v_ids := array_remove(ARRAY[v_phone, nullif(to_jsonb(OLD) ->> 'wa_user_id', '')], NULL);

  DELETE FROM public.notifications WHERE contact_id = OLD.id;

  -- Campañas. Primero la campaña y después la persona, como quien envía.
  PERFORM 1 FROM public.broadcasts
    WHERE id IN (SELECT broadcast_id FROM public.broadcast_recipients WHERE contact_id = OLD.id AND status = 'pending')
    ORDER BY id FOR NO KEY UPDATE;
  UPDATE public.broadcast_recipients
    SET send_params = NULL,
        outcome_code = CASE WHEN status = 'pending' THEN 'contact_deleted' ELSE outcome_code END,
        status = CASE WHEN status = 'pending' THEN 'skipped' ELSE status END
    WHERE contact_id = OLD.id AND (send_params IS NOT NULL OR status = 'pending');

  -- Bajas: se queda solo el número, que es lo que impide volver a escribirle.
  IF v_phone IS NOT NULL THEN
    INSERT INTO public.broadcast_opt_outs (account_id, phone_normalized, source, created_by, created_at)
      SELECT OLD.account_id, v_phone, source, created_by, created_at
      FROM public.broadcast_opt_outs
      WHERE account_id = OLD.account_id AND contact_id = OLD.id AND revoked_at IS NULL
      LIMIT 1
      ON CONFLICT DO NOTHING;
  END IF;
  DELETE FROM public.broadcast_opt_outs
    WHERE account_id = OLD.account_id AND contact_id = OLD.id
      AND (phone_normalized IS NULL OR revoked_at IS NOT NULL);

  -- Negocios: quedan importe, etapa y fechas.
  UPDATE public.deals SET notes = NULL WHERE contact_id = OLD.id AND notes IS NOT NULL;
  FOR v_text IN
    -- Lo más largo primero: «+51 999» antes que «999».
    SELECT btrim(value) FROM unnest(ARRAY[
      OLD.name, OLD.email, OLD.phone, '+' || OLD.phone_normalized, OLD.phone_normalized
    ]) AS value
    WHERE char_length(btrim(value)) >= 3 ORDER BY char_length(value) DESC
  LOOP
    UPDATE public.deals
      SET title = regexp_replace(title,
        '(?<!\w)' || regexp_replace(v_text, '([^[:alnum:][:space:]])', '\\\1', 'g') || '(?!\w)',
        '[contacto eliminado]', 'gi')
      WHERE contact_id = OLD.id AND strpos(lower(title), lower(v_text)) > 0;
  END LOOP;

  DELETE FROM public.whatsapp_call_grants WHERE account_id = OLD.account_id AND recipient = v_phone;

  -- Trabajos: los que hablan de su ficha y los que traen lo que entregó Meta.
  DELETE FROM public.background_jobs
    WHERE account_id = OLD.account_id AND status <> 'done' AND strpos(payload::text, OLD.id::text) > 0;
  FOR v_job IN
    SELECT id, kind, payload FROM public.background_jobs
    WHERE account_id = OLD.account_id AND status <> 'done' AND kind LIKE 'whatsapp.%'
      AND EXISTS (SELECT 1 FROM unnest(v_ids) AS person WHERE strpos(payload::text, person) > 0)
    FOR UPDATE
  LOOP
    v_rest := public.without_person(v_job.payload, v_ids);
    CONTINUE WHEN v_rest = v_job.payload;
    IF v_rest IS NULL OR v_rest = '[]'::jsonb OR v_job.kind NOT IN ('whatsapp.delivery', 'whatsapp.status') THEN
      DELETE FROM public.background_jobs WHERE id = v_job.id;
    ELSE
      UPDATE public.background_jobs SET payload = v_rest WHERE id = v_job.id;
    END IF;
  END LOOP;
  -- La fila terminada se queda: impide guardar otra vez el mismo mensaje.
  UPDATE public.background_jobs SET order_key = NULL
    WHERE account_id = OLD.account_id AND status = 'done' AND order_key = ANY (v_ids);
  RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER clear_contact_traces
  BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.clear_contact_traces();

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.chat_media_path(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.unused_chat_media(uuid, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.without_person(jsonb, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_conversation_data() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_contact_traces() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_media_path(text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.unused_chat_media(uuid, text[]) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('085', 'supabase/migrations/085_data_lifecycle.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  086_whatsapp_user_id.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 086_whatsapp_user_id
--
-- Un cliente con nombre de usuario de WhatsApp puede escribir sin mostrar su
-- número. Meta lo identifica entonces por un id propio de cada empresa
-- («PE.1349…»), que también sirve para contestarle:
--
--   1. `contacts.wa_user_id` guarda ese id. Dentro de una empresa es de un
--      solo contacto. `phone` sigue siendo obligatorio y vale ’’ sin número.
--   2. `contacts.wa_phone` guarda el número que Meta mandó junto con ese id.
--      Solo a ese número se le contesta: uno anotado a mano en la ficha de
--      quien oculta el suyo puede ser de otra persona.
--   3. `link_whatsapp_user` lo pasa al contacto que tiene el número cuando
--      Meta manda los dos juntos. Si la persona ya tenía otro chat, no se
--      fusionan: el otro contacto apunta al que sigue en uso y su baja de
--      campañas se copia. Si Meta avisa de que la persona cambió de número, el
--      anterior se retira de la ficha y queda en una nota.
--
-- Va antes del despliegue: solo añade columnas vacías y una función, y la
-- aplicación desplegada hoy no las usa. Idempotente. En una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS wa_user_id text,
  ADD COLUMN IF NOT EXISTS wa_phone text,
  ADD COLUMN IF NOT EXISTS continues_in_contact_id uuid;

ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_wa_user_id_check;
ALTER TABLE public.contacts ADD CONSTRAINT contacts_wa_user_id_check
  CHECK (wa_user_id <> '' AND char_length(wa_user_id) <= 200);

-- Con la empresa en la clave, un contacto solo puede apuntar a otro de la suya.
ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_continues_in_fkey;
ALTER TABLE public.contacts ADD CONSTRAINT contacts_continues_in_fkey
  FOREIGN KEY (continues_in_contact_id, account_id) REFERENCES public.contacts (id, account_id)
  ON DELETE SET NULL (continues_in_contact_id);

COMMENT ON COLUMN public.contacts.wa_user_id IS
  'Id de la persona en WhatsApp para esta empresa. Lo asigna Meta; permite reconocerla y contestarle sin su número.';
COMMENT ON COLUMN public.contacts.wa_phone IS
  'Número, solo dígitos, que Meta mandó junto con `wa_user_id`. Mientras no coincida con `phone`, se contesta al id.';
COMMENT ON COLUMN public.contacts.continues_in_contact_id IS
  'Es la misma persona que este otro contacto, y sus mensajes nuevos llegan allí.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_account_wa_user
  ON public.contacts (account_id, wa_user_id) WHERE wa_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contacts_continues_in
  ON public.contacts (continues_in_contact_id) WHERE continues_in_contact_id IS NOT NULL;

-- Retira de una ficha un número que ya no es de esa persona. Queda en una nota
-- del equipo, porque pudo anotarlo alguien a mano.
CREATE OR REPLACE FUNCTION public.release_contact_phone(p_account uuid, p_contact uuid, p_note text)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  WITH released AS (
    SELECT id, phone FROM public.contacts
      WHERE id = p_contact AND account_id = p_account AND phone_normalized <> '' FOR NO KEY UPDATE
  ), noted AS (
    INSERT INTO public.contact_notes (account_id, contact_id, note_text)
      SELECT p_account, id, p_note || ' ' || phone FROM released
  )
  UPDATE public.contacts c SET phone = '', wa_phone = NULL, updated_at = now()
    FROM released WHERE c.id = released.id;
$$;
REVOKE ALL ON FUNCTION public.release_contact_phone(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_contact_phone(uuid, uuid, text) TO service_role;

-- `p_alias`: el contacto que se creó para ese id antes de que existiera la
-- columna; NULL si no hace falta buscarlo. `p_phone`: el número que Meta manda
-- con el id, solo dígitos; NULL si no manda ninguno. `p_previous`: el id al que
-- sustituye, cuando Meta avisa de que la persona cambió de número. Devuelve los
-- contactos que dejan de recibir los mensajes de esta persona.
CREATE OR REPLACE FUNCTION public.link_whatsapp_user(
  p_account uuid, p_contact uuid, p_wa_user_id text, p_alias uuid DEFAULT NULL,
  p_phone text DEFAULT NULL, p_previous text DEFAULT NULL
) RETURNS SETOF uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_other uuid;
  v_contact public.contacts;
BEGIN
  -- Siempre en el mismo orden: dos mensajes a la vez esperan, no se bloquean.
  PERFORM 1 FROM public.contacts
    WHERE account_id = p_account AND (id IN (p_contact, p_alias) OR wa_user_id IN (p_wa_user_id, p_previous))
    ORDER BY id FOR NO KEY UPDATE;

  -- El número que Meta mandaba con el id anterior puede ser ya de otra persona.
  PERFORM public.release_contact_phone(p_account, id, 'Cambió de número. El anterior era')
    FROM public.contacts
    WHERE account_id = p_account AND wa_user_id = p_previous
      AND wa_phone = phone_normalized AND phone_normalized IS DISTINCT FROM p_phone;

  SELECT * INTO v_contact FROM public.contacts WHERE id = p_contact AND account_id = p_account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contact not found' USING ERRCODE = 'P0002';
  END IF;

  FOR v_other IN
    UPDATE public.contacts SET wa_user_id = NULL, wa_phone = NULL, continues_in_contact_id = p_contact
      WHERE account_id = p_account AND id <> p_contact
        AND (wa_user_id IN (p_wa_user_id, p_previous)
          OR (id = p_alias AND wa_user_id IS NULL AND phone_normalized = '' AND continues_in_contact_id IS NULL))
      RETURNING id
  LOOP
    PERFORM public.set_broadcast_opt_out(p_account, p_contact, true, o.source, o.created_by)
      FROM public.broadcast_opt_outs o
      WHERE o.account_id = p_account AND o.contact_id = v_other AND o.revoked_at IS NULL;
    RETURN NEXT v_other;
  END LOOP;

  IF p_phone IS NOT NULL AND v_contact.phone_normalized <> p_phone THEN
    PERFORM public.release_contact_phone(p_account, p_contact, 'WhatsApp indica otro número. El anotado era');
    UPDATE public.contacts SET phone = p_phone WHERE id = p_contact AND account_id = p_account;
  END IF;
  UPDATE public.contacts SET
      wa_user_id = p_wa_user_id,
      wa_phone = CASE WHEN p_phone IS NULL AND wa_user_id = p_wa_user_id THEN wa_phone ELSE p_phone END,
      continues_in_contact_id = NULL
    WHERE id = p_contact AND account_id = p_account;
END;
$$;
REVOKE ALL ON FUNCTION public.link_whatsapp_user(uuid, uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_whatsapp_user(uuid, uuid, text, uuid, text, text) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('086', 'supabase/migrations/086_whatsapp_user_id.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  087_conversation_ads.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 087_conversation_ads
--
-- El anuncio del que viene el cliente, dentro del chat.
--
--   1. `conversation_ads`: lo que enseña la tarjeta de cada anuncio. Es
--      contexto interno, y lo lee quien puede leer la conversación.
--      `attribution_events` sigue pidiendo `contacts.read`.
--   2. Se rellena sola al guardar un origen de Meta, venga de la aplicación
--      que venga. Si trae imagen, deja el trabajo de copiarla: Meta no dice
--      cuánto dura su dirección.
--   3. Al borrarse la tarjeta, queda anotado que hay que borrar esa copia.
--   4. `attribution_events` recuerda si el origen llegó en un aviso de álbum,
--      que no es un mensaje, y si ese aviso abrió la ficha del cliente.
--
-- Los orígenes ya guardados tienen su tarjeta, sin imagen: no se pide nada a
-- Meta.
--
-- Se aplica ANTES de desplegar; la aplicación anterior sigue igual. Necesita
-- la 078 y la 085. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.attribution_events
  ADD COLUMN IF NOT EXISTS album_notice boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS opened_contact boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.attribution_events.album_notice IS
  'El origen llegó en el aviso de un álbum: `wamid` no es de ningún mensaje del chat.';
COMMENT ON COLUMN public.attribution_events.opened_contact IS
  'Ese aviso creó la ficha: el primer mensaje que llegue después es el de un contacto nuevo.';

-- ------------------------------------------------------------
-- 1. Tarjetas
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.conversation_ads (
  id uuid PRIMARY KEY REFERENCES public.attribution_events(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  wamid text NOT NULL,
  album boolean NOT NULL DEFAULT false,
  is_post boolean NOT NULL DEFAULT false,
  is_video boolean NOT NULL DEFAULT false,
  reference text,
  headline text,
  body text,
  source_url text CHECK (source_url ~* '^https://'),
  image_path text,
  occurred_at timestamptz NOT NULL
);

COMMENT ON TABLE public.conversation_ads IS
  'Anuncio de Meta que trajo cada mensaje. Solo para el equipo. Lo escribe el servidor.';
COMMENT ON COLUMN public.conversation_ads.album IS
  '`wamid` es el de un aviso de álbum: la tarjeta va en la primera foto que le sigue.';
COMMENT ON COLUMN public.conversation_ads.image_path IS
  'Copia de la imagen en `chat-media`. Nulo si no hay o todavía no se copió.';

CREATE INDEX IF NOT EXISTS idx_conversation_ads_conversation
  ON public.conversation_ads (conversation_id);
CREATE INDEX IF NOT EXISTS idx_conversation_ads_account
  ON public.conversation_ads (account_id);

ALTER TABLE public.conversation_ads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.conversation_ads FROM anon, authenticated;
GRANT SELECT ON public.conversation_ads TO authenticated;
GRANT ALL ON public.conversation_ads TO service_role;

DROP POLICY IF EXISTS conversation_ads_select ON public.conversation_ads;
CREATE POLICY conversation_ads_select ON public.conversation_ads FOR SELECT TO authenticated
  USING (account_id = (SELECT public.permitted_account('conversations.read')));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime')
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'conversation_ads')
  THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.conversation_ads;
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 2. Cada origen de Meta deja su tarjeta
-- ------------------------------------------------------------

-- Devuelve si la creó. Un enlace propio o un origen puesto a mano no la tienen.
CREATE OR REPLACE FUNCTION public.record_conversation_ad(p_event public.attribution_events, p_album boolean)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF p_event.conversation_id IS NULL OR p_event.wamid IS NULL
    OR btrim(concat(p_event.raw ->> 'source_id', p_event.raw ->> 'ctwa_clid')) = ''
  THEN RETURN false; END IF;

  INSERT INTO public.conversation_ads (id, account_id, conversation_id, wamid, album, is_post, is_video,
    reference, headline, body, source_url, occurred_at)
  SELECT p_event.id, p_event.account_id, p_event.conversation_id, p_event.wamid, p_album,
    coalesce(lower(btrim(p_event.raw ->> 'source_type')) = 'post', false),
    coalesce(lower(btrim(p_event.raw ->> 'media_type')) = 'video', false),
    nullif(left(btrim(p_event.raw ->> 'source_id'), 200), ''),
    nullif(left(btrim(p_event.raw ->> 'headline'), 300), ''),
    nullif(left(btrim(p_event.raw ->> 'body'), 1000), ''),
    (SELECT url FROM (SELECT btrim(p_event.raw ->> 'source_url') AS url) AS link
      WHERE url ~* '^https://' AND char_length(url) <= 2000),
    p_event.occurred_at
  ON CONFLICT (id) DO NOTHING;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.attribution_event_ad()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.record_conversation_ad(NEW, NEW.album_notice)
    AND (btrim(NEW.raw ->> 'image_url') ~* '^https://' OR btrim(NEW.raw ->> 'thumbnail_url') ~* '^https://')
  THEN
    -- Con la conversación, para que al borrarla se descarte (085).
    INSERT INTO public.background_jobs (account_id, kind, payload, dedupe_key)
      VALUES (NEW.account_id, 'attribution.image',
        jsonb_build_object('ad', NEW.id, 'conversation', NEW.conversation_id), NEW.id::text)
      ON CONFLICT (account_id, kind, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER attribution_event_ad
  AFTER INSERT ON public.attribution_events
  FOR EACH ROW EXECUTE FUNCTION public.attribution_event_ad();

-- ------------------------------------------------------------
-- 3. La copia se borra con la tarjeta
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.release_conversation_ad()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Aunque `image_path` sea nulo: la copia pudo subirse y no quedar anotada, y
  -- borrar un archivo que no existe no es un error. Si se borra la empresa
  -- entera, su cola se va con ella.
  INSERT INTO public.background_jobs (account_id, kind, payload)
    SELECT id, 'storage.delete',
      jsonb_build_object('paths', jsonb_build_array('account-' || OLD.account_id || '/ads/' || OLD.id))
    FROM public.accounts WHERE id = OLD.account_id;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER release_conversation_ad
  AFTER DELETE ON public.conversation_ads
  FOR EACH ROW EXECUTE FUNCTION public.release_conversation_ad();

-- ------------------------------------------------------------
-- 4. Los que ya estaban guardados
-- ------------------------------------------------------------

-- Sin un mensaje con ese id, lo trajo el aviso de un álbum.
SELECT count(public.record_conversation_ad(e, NOT EXISTS (
    SELECT 1 FROM public.messages m WHERE m.conversation_id = e.conversation_id AND m.message_id = e.wamid)))
  FROM public.attribution_events e
  WHERE e.conversation_id IS NOT NULL AND e.wamid IS NOT NULL AND e.raw IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.conversation_ads a WHERE a.id = e.id);

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.record_conversation_ad(public.attribution_events, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.attribution_event_ad() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_conversation_ad() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('087', 'supabase/migrations/087_conversation_ads.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  088_ai_notes_on_request.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 088_ai_notes_on_request
--
-- El botón «Generar notas»: pone al día de una vez las notas de IA que faltan o
-- que se quedaron atrás.
--
--   1. `ai_summary_jobs` recuerda qué notas pidió una persona. Sigue habiendo
--      un solo trabajo por chat, lo pida quien lo pida.
--   2. `ai_summary_runs`: cómo va la última petición de cada empresa.
--   3. Contar lo pendiente, empezar, detener y dar por fallida una nota.
--   4. En cada empresa, lo pedido a mano va detrás de sus resúmenes automáticos.
--      Entre empresas la cola sigue por turnos, como hasta ahora. La instalación
--      anterior no toma lo pedido solo a mano.
--   5. Una petición larga no cuenta como cola atascada en los avisos.
--
-- Los resúmenes automáticos no cambian. Sin pulsar el botón, nada cambia.
--
-- Se aplica ANTES de desplegar; la aplicación anterior sigue igual. Necesita
-- la 076 y la 081. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Quién pidió cada nota
-- ------------------------------------------------------------

-- `manual_version = request_version` es «solo la pidió una persona»: cuando la
-- pide también la tarea automática, `request_version` sube y deja de serlo.
ALTER TABLE public.ai_summary_jobs
  ADD COLUMN IF NOT EXISTS manual_version bigint,
  ADD COLUMN IF NOT EXISTS manual_failures integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.ai_summary_jobs.manual_version IS
  'Nulo: no la pidió nadie a mano. Igual a `request_version`: solo a mano. Otro valor: también la tarea automática.';

-- ------------------------------------------------------------
-- 2. La última petición de cada empresa
-- ------------------------------------------------------------

-- Lo que falta se cuenta en la cola. Solo recuentos: ningún dato de clientes.
CREATE TABLE IF NOT EXISTS public.ai_summary_runs (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  stopped_at timestamptz,
  done integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  cancelled integer NOT NULL DEFAULT 0,
  failing_since timestamptz,
  failures_in_a_row integer NOT NULL DEFAULT 0,
  last_error text
);

COMMENT ON TABLE public.ai_summary_runs IS
  'Última vez que una empresa pidió generar sus notas. La lee y la escribe el servidor.';
COMMENT ON COLUMN public.ai_summary_runs.failing_since IS
  'Primer fallo desde la última nota hecha. Nulo si la última salió bien.';

ALTER TABLE public.ai_summary_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_summary_runs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ai_summary_runs TO service_role;

-- Un trabajo se borra al terminar. Si era de una petición, cuenta: hecha si su
-- nota quedó al día, fallida si se descartó. Un chat borrado no es ninguna de
-- las dos. Vale también para la versión anterior de la aplicación.
CREATE OR REPLACE FUNCTION public.count_manual_ai_summary()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.ai_summary_runs r
  SET done = r.done + result.ok::integer,
      failed = r.failed + (NOT result.ok)::integer,
      failing_since = CASE WHEN result.ok THEN NULL ELSE r.failing_since END,
      failures_in_a_row = CASE WHEN result.ok THEN 0 ELSE r.failures_in_a_row END
  FROM (
    SELECT run.account_id,
      coalesce(note.source_version = v.version OR note.updated_at >= run.started_at, false) AS ok
    FROM public.conversations c
    JOIN public.ai_summary_runs run ON run.account_id = c.account_id
    LEFT JOIN public.ai_summary_content_versions v ON v.conversation_id = c.id
    LEFT JOIN public.ai_conversation_summaries note ON note.conversation_id = c.id
    WHERE c.id = OLD.conversation_id
  ) result
  WHERE r.account_id = result.account_id;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER count_manual_ai_summary
  AFTER DELETE ON public.ai_summary_jobs
  FOR EACH ROW WHEN (OLD.manual_version IS NOT NULL)
  EXECUTE FUNCTION public.count_manual_ai_summary();

-- Cuando la tarea automática pide una que ya estaba pedida a mano, para ella
-- empieza a esperar ahora: la hora del botón la haría pasar por atascada.
CREATE OR REPLACE FUNCTION public.join_manual_ai_summary()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.available_at := greatest(NEW.available_at, now());
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER join_manual_ai_summary
  BEFORE UPDATE ON public.ai_summary_jobs
  FOR EACH ROW WHEN (OLD.manual_version = OLD.request_version AND NEW.request_version > OLD.request_version)
  EXECUTE FUNCTION public.join_manual_ai_summary();

-- ------------------------------------------------------------
-- 3. Contar, empezar, detener y fallar
-- ------------------------------------------------------------

-- El mismo filtro que la pasada diaria, sin los chats que se quedaron sin
-- mensajes: de esos no hay nada que resumir.
CREATE OR REPLACE FUNCTION public.ai_summary_backlog(p_account uuid, p_since timestamptz)
RETURNS TABLE (conversation_id uuid, has_note boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT c.id, note.conversation_id IS NOT NULL
  FROM public.conversations c
  JOIN public.ai_summary_content_versions v ON v.conversation_id = c.id
  LEFT JOIN public.ai_conversation_summaries note ON note.conversation_id = c.id
  WHERE c.account_id = p_account
    AND (p_since IS NULL OR c.last_message_at >= p_since)
    AND note.source_version IS DISTINCT FROM v.version
    AND EXISTS (SELECT 1 FROM public.messages m WHERE m.conversation_id = c.id);
$$;

-- Cuántas notas faltan y cómo va la petición. `ahead` son las que la cola hará
-- antes que las de esta empresa: sus automáticas y, por turnos, las de otras.
CREATE OR REPLACE FUNCTION public.ai_summary_run_status(p_account uuid, p_since timestamptz)
RETURNS TABLE (
  missing integer, outdated integer, pending integer, ahead integer,
  started_at timestamptz, stopped_at timestamptz,
  done integer, failed integer, cancelled integer, last_error text
)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH backlog AS (
    SELECT count(*) FILTER (WHERE NOT b.has_note)::integer AS missing,
      count(*) FILTER (WHERE b.has_note)::integer AS outdated
    FROM public.ai_summary_backlog(p_account, p_since) b
  ), queue AS (
    SELECT c.account_id, count(*)::integer AS total, count(j.manual_version)::integer AS manual
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    GROUP BY c.account_id
  ), own AS (
    SELECT coalesce(sum(q.manual), 0)::integer AS manual, coalesce(sum(q.total - q.manual), 0)::integer AS automatic
    FROM queue q WHERE q.account_id = p_account
  )
  SELECT b.missing, b.outdated, o.manual,
    (o.automatic + (
      SELECT coalesce(sum(least(q.total, CASE WHEN o.manual > 0 THEN o.manual ELSE b.missing + b.outdated END)), 0)
      FROM queue q WHERE q.account_id <> p_account
    ))::integer,
    r.started_at, r.stopped_at, r.done, r.failed, r.cancelled, r.last_error
  FROM backlog b CROSS JOIN own o
  LEFT JOIN public.ai_summary_runs r ON r.account_id = p_account;
$$;

-- Devuelve cuántas notas pidió; nulo si ya hay una petición en marcha. Dos a la
-- vez esperan turno y la segunda encuentra la primera.
CREATE OR REPLACE FUNCTION public.start_ai_summary_run(p_account uuid, p_since timestamptz)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  requested integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ai_summary_run:' || p_account, 0));
  IF EXISTS (
    SELECT 1 FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE c.account_id = p_account AND j.manual_version IS NOT NULL
  ) THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.ai_summary_jobs AS jobs (conversation_id, manual_version)
  SELECT b.conversation_id, 1 FROM public.ai_summary_backlog(p_account, p_since) b
  ORDER BY b.conversation_id
  -- Ya estaba en la cola. La versión sube por si se está descartando ahora.
  ON CONFLICT (conversation_id) DO UPDATE
  SET request_version = jobs.request_version + 1,
      available_at = least(jobs.available_at, now()),
      -- Los intentos de antes alargarían hasta una hora el siguiente.
      attempts = 0,
      manual_version = 0,
      manual_failures = 0;
  GET DIAGNOSTICS requested = ROW_COUNT;

  IF requested > 0 THEN
    INSERT INTO public.ai_summary_runs (account_id) VALUES (p_account)
    ON CONFLICT (account_id) DO UPDATE
    SET started_at = now(), stopped_at = NULL, done = 0, failed = 0, cancelled = 0,
        failing_since = NULL, failures_in_a_row = 0, last_error = NULL;
  END IF;
  RETURN requested;
END;
$$;

-- Deja de pedir las que no han empezado y dice cuántas eran. Las que también
-- pidió la tarea automática siguen en la cola, ya solo como suyas.
CREATE OR REPLACE FUNCTION public.release_manual_ai_summaries(p_account uuid)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  released uuid[];
  only_manual uuid[];
BEGIN
  released := ARRAY(
    SELECT j.conversation_id
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE c.account_id = p_account AND j.manual_version IS NOT NULL
      AND (j.lease_until IS NULL OR j.lease_until <= now())
    ORDER BY j.conversation_id
    FOR UPDATE OF j
  );
  only_manual := ARRAY(
    SELECT j.conversation_id FROM public.ai_summary_jobs j
    WHERE j.conversation_id = ANY (released) AND j.manual_version = j.request_version
  );
  UPDATE public.ai_summary_jobs SET manual_version = NULL, manual_failures = 0
  WHERE conversation_id = ANY (released);
  DELETE FROM public.ai_summary_jobs WHERE conversation_id = ANY (only_manual);
  RETURN cardinality(released);
END;
$$;

CREATE OR REPLACE FUNCTION public.stop_ai_summary_run(p_account uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  released integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ai_summary_run:' || p_account, 0));
  released := public.release_manual_ai_summaries(p_account);
  UPDATE public.ai_summary_runs
  SET cancelled = cancelled + released, stopped_at = coalesce(stopped_at, now())
  WHERE account_id = p_account AND (released > 0 OR EXISTS (
    SELECT 1 FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE c.account_id = p_account AND j.manual_version IS NOT NULL
  ));
END;
$$;

-- Deja de esperar una nota que no salió. Si también la pidió la tarea automática
-- sigue en la cola como suya y devuelve falso.
CREATE OR REPLACE FUNCTION public.give_up_manual_ai_summary(p_conversation uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- Primero la marca: así el borrado no vuelve a contarla.
  UPDATE public.ai_summary_jobs j SET manual_version = NULL, manual_failures = 0
  WHERE j.conversation_id = p_conversation AND j.manual_version <> j.request_version;
  IF FOUND THEN RETURN false; END IF;
  UPDATE public.ai_summary_jobs SET manual_version = NULL WHERE conversation_id = p_conversation;
  DELETE FROM public.ai_summary_jobs WHERE conversation_id = p_conversation;
  RETURN true;
END;
$$;

-- Un intento fallido. Con una nota automática no hace nada: esa se reintenta
-- como siempre. La pedida a mano se da por fallida al tercer intento, o antes
-- si repetir no sirve (`p_give_up`). Si falla todo (`p_close`, o diez minutos y
-- tres fallos seguidos sin que salga ninguna), se cierra la petición entera.
-- Devuelve si la nota salió de la cola: entonces no hay que reintentarla.
CREATE OR REPLACE FUNCTION public.fail_manual_ai_summary(
  target_conversation_id uuid, token uuid, p_code text, p_give_up boolean, p_close boolean
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  run public.ai_summary_runs%ROWTYPE;
  owner_account uuid;
  tries integer;
  lost integer := 0;
  closing boolean;
  gone boolean := false;
BEGIN
  UPDATE public.ai_summary_jobs j SET manual_failures = j.manual_failures + 1
  FROM public.conversations c
  WHERE j.conversation_id = target_conversation_id AND c.id = j.conversation_id
    AND j.lease_token = token AND j.lease_until > now() AND j.manual_version IS NOT NULL
  RETURNING c.account_id, j.manual_failures INTO owner_account, tries;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT r.* INTO run FROM public.ai_summary_runs r WHERE r.account_id = owner_account;
  closing := p_close OR coalesce(
    run.failing_since < now() - interval '10 minutes' AND run.failures_in_a_row >= 2, false);
  IF closing THEN
    lost := public.release_manual_ai_summaries(owner_account);
  END IF;
  IF closing OR p_give_up OR tries >= 3 OR run.stopped_at IS NOT NULL THEN
    lost := lost + 1;
    gone := public.give_up_manual_ai_summary(target_conversation_id);
  END IF;

  UPDATE public.ai_summary_runs r
  SET failed = r.failed + lost, last_error = p_code,
      failing_since = coalesce(r.failing_since, now()), failures_in_a_row = r.failures_in_a_row + 1
  WHERE r.account_id = owner_account;
  RETURN gone;
END;
$$;

-- Si el proceso se apagó a mitad de una nota, nadie anotó el fallo. Cuenta como
-- un intento, y si ya se había detenido la petición no se vuelve a empezar.
CREATE OR REPLACE FUNCTION public.expire_manual_ai_summaries()
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  interrupted record;
BEGIN
  FOR interrupted IN
    SELECT j.conversation_id, c.account_id, j.manual_failures + 1 AS tries, r.stopped_at
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    LEFT JOIN public.ai_summary_runs r ON r.account_id = c.account_id
    WHERE j.manual_version IS NOT NULL AND j.lease_until <= now()
    ORDER BY j.conversation_id
    FOR UPDATE OF j SKIP LOCKED
  LOOP
    IF interrupted.stopped_at IS NULL AND interrupted.tries < 3 THEN
      UPDATE public.ai_summary_jobs
      SET manual_failures = interrupted.tries, lease_token = NULL, lease_until = NULL
      WHERE conversation_id = interrupted.conversation_id;
      CONTINUE;
    END IF;
    PERFORM public.give_up_manual_ai_summary(interrupted.conversation_id);
    UPDATE public.ai_summary_runs r
    SET cancelled = r.cancelled + (r.stopped_at IS NOT NULL)::integer,
        failed = r.failed + (r.stopped_at IS NULL)::integer,
        last_error = CASE WHEN r.stopped_at IS NULL THEN 'summary_interrupted' ELSE r.last_error END
    WHERE r.account_id = interrupted.account_id;
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 4. Turnos de la cola
-- ------------------------------------------------------------

-- La usa la versión anterior de la aplicación, que descarta las notas si los
-- resúmenes automáticos están apagados: no toma las que solo se pidieron a mano.
CREATE OR REPLACE FUNCTION public.claim_ai_summary_job()
RETURNS TABLE (
  conversation_id uuid,
  request_version bigint,
  lease_token uuid,
  attempts integer
)
LANGUAGE sql
SET search_path = ''
AS $$
  WITH due AS (
    SELECT j.conversation_id
    FROM public.ai_summary_jobs j
    WHERE j.available_at <= now() AND (j.lease_until IS NULL OR j.lease_until <= now())
      AND j.manual_version IS DISTINCT FROM j.request_version
    ORDER BY j.available_at, j.conversation_id
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.ai_summary_jobs j
  SET lease_token = gen_random_uuid(),
      lease_until = now() + interval '5 minutes',
      attempts = j.attempts + 1
  FROM due
  WHERE j.conversation_id = due.conversation_id
  RETURNING j.conversation_id, j.request_version, j.lease_token, j.attempts;
$$;

-- Igual que en la 076, con lo pedido solo a mano detrás de lo automático: una
-- petición de cientos de chats no retrasa el resumen de uno que se cierra en la
-- misma empresa.
CREATE OR REPLACE FUNCTION public.claim_next_ai_summary_job(p_served uuid[])
RETURNS TABLE (
  conversation_id uuid, account_id uuid, request_version bigint, lease_token uuid, attempts integer
)
LANGUAGE plpgsql SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.expire_manual_ai_summaries();
  RETURN QUERY
  WITH due AS (
    SELECT j.conversation_id, c.account_id
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE j.available_at <= now() AND (j.lease_until IS NULL OR j.lease_until <= now())
    ORDER BY coalesce(cardinality(array_positions(p_served, c.account_id)), 0),
      j.manual_version IS NOT DISTINCT FROM j.request_version, j.available_at, j.conversation_id
    LIMIT 1
    FOR UPDATE OF j SKIP LOCKED
  )
  UPDATE public.ai_summary_jobs j
  SET lease_token = gen_random_uuid(),
      lease_until = now() + interval '5 minutes',
      attempts = j.attempts + 1
  FROM due
  WHERE j.conversation_id = due.conversation_id
  RETURNING j.conversation_id, due.account_id, j.request_version, j.lease_token, j.attempts;
END;
$$;

-- ------------------------------------------------------------
-- 5. Avisos: igual que en la 081, sin lo pedido solo a mano en `summaries_due`.
-- Si la tarea se detiene, lo dice su latido.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.operations_snapshot() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'now', now(),
    'schema', (SELECT coalesce(jsonb_agg(version ORDER BY version), '[]'::jsonb) FROM public.schema_release),
    'crons', (SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.name), '[]'::jsonb) FROM public.cron_heartbeats h),
    -- Misma pregunta que la fila «cierre de credenciales» de check-applied.sql.
    'compat_bridge_open',
      has_column_privilege('authenticated', 'public.ai_configs', 'api_key', 'SELECT')
      OR has_column_privilege('authenticated', 'public.ad_accounts', 'access_token_encrypted', 'SELECT')
      OR has_column_privilege('authenticated', 'public.call_sessions', 'offer_sdp', 'SELECT')
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname = 'public'
        AND tablename = 'whatsapp_config' AND policyname = 'whatsapp_config_select_compat'),
    'waits_due', (SELECT jsonb_build_object('count', count(*), 'oldest', min(run_at))
      FROM public.automation_pending_executions WHERE status = 'pending' AND run_at <= now()),
    'summaries_due', (SELECT jsonb_build_object('count', count(*), 'oldest', min(available_at))
      FROM public.ai_summary_jobs
      WHERE available_at <= now() AND manual_version IS DISTINCT FROM request_version)
  );
$$;

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.count_manual_ai_summary() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_summary_backlog(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_summary_run_status(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_ai_summary_run(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_manual_ai_summaries(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stop_ai_summary_run(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_manual_ai_summary(uuid, uuid, text, boolean, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.give_up_manual_ai_summary(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_manual_ai_summaries() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.join_manual_ai_summary() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_summary_backlog(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_summary_run_status(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.start_ai_summary_run(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_manual_ai_summaries(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.stop_ai_summary_run(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_manual_ai_summary(uuid, uuid, text, boolean, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.give_up_manual_ai_summary(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_manual_ai_summaries() TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('088', 'supabase/migrations/088_ai_notes_on_request.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  PERMISOS POR DEFECTO: DEJARLOS COMO ESTABAN
-- ############################################################
DO $grants$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY string_to_array(current_setting('wacrm.closed_default_grants', true), ',') LOOP
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM %I', r);
  END LOOP;
END
$grants$;

-- ############################################################
-- ##  REGISTRO DE APLICACION  (P0-SEC-07)
-- ############################################################

-- Deja constancia de que este bundle se aplicó, para que
-- docs/deploy/check-applied.sql pueda responder "que le falta a este
-- proyecto" sin deducirlo del esquema.
--
-- Una fila por MIGRACION, no por bundle: los bundles se solapan
-- (full-install contiene todas), asi que registrar por archivo haria
-- imposible saber si una migracion concreta esta puesta.
--
-- ON CONFLICT DO NOTHING: reejecutar no duplica filas ni reescribe la
-- fecha. La primera aplicacion es el dato con valor; la repeticion no.
CREATE TABLE IF NOT EXISTS public.schema_release (
  version TEXT PRIMARY KEY,
  bundle TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  applied_by TEXT NOT NULL DEFAULT current_user
);
ALTER TABLE public.schema_release ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.schema_release FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.schema_release TO service_role;

INSERT INTO public.schema_release (version, bundle) VALUES
  ('001', 'docs/deploy/full-install.sql'),
  ('002', 'docs/deploy/full-install.sql'),
  ('003', 'docs/deploy/full-install.sql'),
  ('004', 'docs/deploy/full-install.sql'),
  ('005', 'docs/deploy/full-install.sql'),
  ('006', 'docs/deploy/full-install.sql'),
  ('007', 'docs/deploy/full-install.sql'),
  ('008', 'docs/deploy/full-install.sql'),
  ('009', 'docs/deploy/full-install.sql'),
  ('010', 'docs/deploy/full-install.sql'),
  ('011', 'docs/deploy/full-install.sql'),
  ('012', 'docs/deploy/full-install.sql'),
  ('013', 'docs/deploy/full-install.sql'),
  ('014', 'docs/deploy/full-install.sql'),
  ('015', 'docs/deploy/full-install.sql'),
  ('016', 'docs/deploy/full-install.sql'),
  ('017', 'docs/deploy/full-install.sql'),
  ('018', 'docs/deploy/full-install.sql'),
  ('019', 'docs/deploy/full-install.sql'),
  ('020', 'docs/deploy/full-install.sql'),
  ('021', 'docs/deploy/full-install.sql'),
  ('022', 'docs/deploy/full-install.sql'),
  ('023', 'docs/deploy/full-install.sql'),
  ('024', 'docs/deploy/full-install.sql'),
  ('025', 'docs/deploy/full-install.sql'),
  ('026', 'docs/deploy/full-install.sql'),
  ('027', 'docs/deploy/full-install.sql'),
  ('028', 'docs/deploy/full-install.sql'),
  ('029', 'docs/deploy/full-install.sql'),
  ('030', 'docs/deploy/full-install.sql'),
  ('031', 'docs/deploy/full-install.sql'),
  ('032', 'docs/deploy/full-install.sql'),
  ('033', 'docs/deploy/full-install.sql'),
  ('034', 'docs/deploy/full-install.sql'),
  ('035', 'docs/deploy/full-install.sql'),
  ('036', 'docs/deploy/full-install.sql'),
  ('037', 'docs/deploy/full-install.sql'),
  ('038', 'docs/deploy/full-install.sql'),
  ('039', 'docs/deploy/full-install.sql'),
  ('040', 'docs/deploy/full-install.sql'),
  ('041', 'docs/deploy/full-install.sql'),
  ('042', 'docs/deploy/full-install.sql'),
  ('043', 'docs/deploy/full-install.sql'),
  ('044', 'docs/deploy/full-install.sql'),
  ('045', 'docs/deploy/full-install.sql'),
  ('046', 'docs/deploy/full-install.sql'),
  ('047', 'docs/deploy/full-install.sql'),
  ('048', 'docs/deploy/full-install.sql'),
  ('049', 'docs/deploy/full-install.sql'),
  ('050', 'docs/deploy/full-install.sql'),
  ('051', 'docs/deploy/full-install.sql'),
  ('052', 'docs/deploy/full-install.sql'),
  ('053', 'docs/deploy/full-install.sql'),
  ('054', 'docs/deploy/full-install.sql'),
  ('055', 'docs/deploy/full-install.sql'),
  ('056', 'docs/deploy/full-install.sql'),
  ('057', 'docs/deploy/full-install.sql'),
  ('058', 'docs/deploy/full-install.sql'),
  ('059', 'docs/deploy/full-install.sql'),
  ('060', 'docs/deploy/full-install.sql'),
  ('061', 'docs/deploy/full-install.sql'),
  ('062', 'docs/deploy/full-install.sql'),
  ('063', 'docs/deploy/full-install.sql'),
  ('064', 'docs/deploy/full-install.sql'),
  ('065', 'docs/deploy/full-install.sql'),
  ('066', 'docs/deploy/full-install.sql'),
  ('067', 'docs/deploy/full-install.sql'),
  ('068', 'docs/deploy/full-install.sql'),
  ('069', 'docs/deploy/full-install.sql'),
  ('070', 'docs/deploy/full-install.sql'),
  ('071', 'docs/deploy/full-install.sql'),
  ('072', 'docs/deploy/full-install.sql'),
  ('073', 'docs/deploy/full-install.sql'),
  ('074', 'docs/deploy/full-install.sql'),
  ('075', 'docs/deploy/full-install.sql'),
  ('076', 'docs/deploy/full-install.sql'),
  ('077', 'docs/deploy/full-install.sql'),
  ('078', 'docs/deploy/full-install.sql'),
  ('079', 'docs/deploy/full-install.sql'),
  ('080', 'docs/deploy/full-install.sql'),
  ('081', 'docs/deploy/full-install.sql'),
  ('082', 'docs/deploy/full-install.sql'),
  ('083', 'docs/deploy/full-install.sql'),
  ('084', 'docs/deploy/full-install.sql'),
  ('085', 'docs/deploy/full-install.sql'),
  ('086', 'docs/deploy/full-install.sql'),
  ('087', 'docs/deploy/full-install.sql'),
  ('088', 'docs/deploy/full-install.sql')
ON CONFLICT (version) DO NOTHING;
