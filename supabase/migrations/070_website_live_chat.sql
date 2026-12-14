-- ============================================================
-- 070_website_live_chat
--
-- DaniConnect Slice A: website live chat channel + embeddable
-- widgets. Additive only. Preserves WhatsApp behavior.
--
-- - website_sites / website_widgets: admin-configured embed targets
-- - website_visitor_sessions: anonymous visitor sessions (hashed token)
-- - conversations.channel + widget_id: channel discriminator
-- - contacts.website_visitor_key: channel identity (not a fake WA phone)
-- - website_whatsapp_links: opaque continue-on-WhatsApp correlation
-- ============================================================

-- ------------------------------------------------------------
-- Sites (projects)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS website_sites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS website_sites_account_id_idx
  ON website_sites (account_id);

ALTER TABLE website_sites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS website_sites_select ON website_sites;
CREATE POLICY website_sites_select ON website_sites FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS website_sites_insert ON website_sites;
CREATE POLICY website_sites_insert ON website_sites FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS website_sites_update ON website_sites;
CREATE POLICY website_sites_update ON website_sites FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS website_sites_delete ON website_sites;
CREATE POLICY website_sites_delete ON website_sites FOR DELETE
  USING (is_account_member(account_id, 'admin'));

DROP TRIGGER IF EXISTS set_updated_at ON website_sites;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON website_sites
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ------------------------------------------------------------
-- Widgets
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS website_widgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  site_id UUID NOT NULL REFERENCES website_sites(id) ON DELETE CASCADE,
  -- Public install id — not a secret. Rotatable via new row.
  public_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT 'Website chat',
  is_active BOOLEAN NOT NULL DEFAULT true,
  allowed_origins TEXT[] NOT NULL DEFAULT '{}',
  brand_name TEXT,
  brand_color TEXT NOT NULL DEFAULT '#6d28d9',
  logo_url TEXT,
  welcome_message TEXT NOT NULL DEFAULT 'Hi! How can we help?',
  consent_notice TEXT,
  languages TEXT[] NOT NULL DEFAULT ARRAY['en']::TEXT[],
  -- JSON: { timezone, days: { mon: [[start,end], ...] , ... } } or null = always open
  business_hours JSONB,
  ai_enabled BOOLEAN NOT NULL DEFAULT true,
  flow_id UUID REFERENCES flows(id) ON DELETE SET NULL,
  human_routing TEXT NOT NULL DEFAULT 'unassigned'
    CHECK (human_routing IN ('unassigned', 'round_robin')),
  continue_whatsapp_enabled BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (public_id)
);

CREATE INDEX IF NOT EXISTS website_widgets_account_id_idx
  ON website_widgets (account_id);
CREATE INDEX IF NOT EXISTS website_widgets_site_id_idx
  ON website_widgets (site_id);

ALTER TABLE website_widgets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS website_widgets_select ON website_widgets;
CREATE POLICY website_widgets_select ON website_widgets FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS website_widgets_insert ON website_widgets;
CREATE POLICY website_widgets_insert ON website_widgets FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS website_widgets_update ON website_widgets;
CREATE POLICY website_widgets_update ON website_widgets FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS website_widgets_delete ON website_widgets;
CREATE POLICY website_widgets_delete ON website_widgets FOR DELETE
  USING (is_account_member(account_id, 'admin'));

DROP TRIGGER IF EXISTS set_updated_at ON website_widgets;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON website_widgets
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ------------------------------------------------------------
-- Contacts: website visitor identity (no fake WA phone)
-- ------------------------------------------------------------
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS website_visitor_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS contacts_account_website_visitor_key_uidx
  ON contacts (account_id, website_visitor_key)
  WHERE website_visitor_key IS NOT NULL;

-- ------------------------------------------------------------
-- Conversations: channel discriminator
-- ------------------------------------------------------------
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'whatsapp';

ALTER TABLE conversations
  DROP CONSTRAINT IF EXISTS conversations_channel_check;
ALTER TABLE conversations
  ADD CONSTRAINT conversations_channel_check
  CHECK (channel IN ('whatsapp', 'website'));

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS widget_id UUID REFERENCES website_widgets(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS conversations_account_channel_idx
  ON conversations (account_id, channel);

CREATE INDEX IF NOT EXISTS conversations_widget_id_idx
  ON conversations (widget_id)
  WHERE widget_id IS NOT NULL;

-- ------------------------------------------------------------
-- Visitor sessions (server-side; token stored hashed)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS website_visitor_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  widget_id UUID NOT NULL REFERENCES website_widgets(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  visitor_key TEXT NOT NULL,
  origin TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS website_visitor_sessions_widget_idx
  ON website_visitor_sessions (widget_id);
CREATE INDEX IF NOT EXISTS website_visitor_sessions_conversation_idx
  ON website_visitor_sessions (conversation_id);
CREATE INDEX IF NOT EXISTS website_visitor_sessions_expires_idx
  ON website_visitor_sessions (expires_at);

ALTER TABLE website_visitor_sessions ENABLE ROW LEVEL SECURITY;

-- Dashboard members can read sessions for their account (support/debug).
-- All writes go through service role (public widget API).
DROP POLICY IF EXISTS website_visitor_sessions_select ON website_visitor_sessions;
CREATE POLICY website_visitor_sessions_select ON website_visitor_sessions FOR SELECT
  USING (is_account_member(account_id));

-- ------------------------------------------------------------
-- Continue-on-WhatsApp opaque correlation
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS website_whatsapp_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  widget_id UUID NOT NULL REFERENCES website_widgets(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  claimed_at TIMESTAMPTZ,
  claimed_contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS website_whatsapp_links_conversation_idx
  ON website_whatsapp_links (conversation_id);

ALTER TABLE website_whatsapp_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS website_whatsapp_links_select ON website_whatsapp_links;
CREATE POLICY website_whatsapp_links_select ON website_whatsapp_links FOR SELECT
  USING (is_account_member(account_id));
