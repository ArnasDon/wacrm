-- ============================================================
-- 071_daniconnect_hybrid_extensions
-- Widget modes/branding, enquiries + attribution, CRM outbox.
-- Additive. Preserves WhatsApp + prior website chat schema.
-- ============================================================

-- ------------------------------------------------------------
-- Widget configuration extensions
-- ------------------------------------------------------------
ALTER TABLE website_widgets
  ADD COLUMN IF NOT EXISTS suggested_questions TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE website_widgets
  ADD COLUMN IF NOT EXISTS reply_mode TEXT NOT NULL DEFAULT 'hybrid';

ALTER TABLE website_widgets
  DROP CONSTRAINT IF EXISTS website_widgets_reply_mode_check;
ALTER TABLE website_widgets
  ADD CONSTRAINT website_widgets_reply_mode_check
  CHECK (reply_mode IN ('ai_only', 'human_only', 'hybrid'));

ALTER TABLE website_widgets
  ADD COLUMN IF NOT EXISTS contact_fields JSONB NOT NULL DEFAULT
    '["name","email","phone"]'::jsonb;

ALTER TABLE website_widgets
  ADD COLUMN IF NOT EXISTS offline_message TEXT;

ALTER TABLE website_widgets
  ADD COLUMN IF NOT EXISTS primary_language TEXT NOT NULL DEFAULT 'en';

-- ------------------------------------------------------------
-- Enquiries (Slice B)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS enquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  site_id UUID REFERENCES website_sites(id) ON DELETE SET NULL,
  widget_id UUID REFERENCES website_widgets(id) ON DELETE SET NULL,
  channel TEXT NOT NULL DEFAULT 'website'
    CHECK (channel IN ('website', 'whatsapp', 'other')),
  enquiry_number TEXT NOT NULL,
  name TEXT,
  phone TEXT,
  email TEXT,
  website TEXT,
  project_or_product TEXT,
  requirement TEXT,
  budget TEXT,
  location TEXT,
  timeline TEXT,
  qualification_status TEXT NOT NULL DEFAULT 'new'
    CHECK (qualification_status IN (
      'new', 'contacted', 'qualified', 'unqualified', 'won', 'lost'
    )),
  custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  assigned_agent_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  summary TEXT,
  notes TEXT,
  appointment_request TEXT,
  consent_chat BOOLEAN NOT NULL DEFAULT true,
  consent_marketing BOOLEAN NOT NULL DEFAULT false,
  source TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, enquiry_number)
);

CREATE INDEX IF NOT EXISTS enquiries_account_idx ON enquiries (account_id);
CREATE INDEX IF NOT EXISTS enquiries_contact_idx ON enquiries (contact_id);
CREATE INDEX IF NOT EXISTS enquiries_conversation_idx ON enquiries (conversation_id);
CREATE INDEX IF NOT EXISTS enquiries_status_idx ON enquiries (account_id, qualification_status);
CREATE INDEX IF NOT EXISTS enquiries_created_idx ON enquiries (account_id, created_at DESC);

ALTER TABLE enquiries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS enquiries_select ON enquiries;
CREATE POLICY enquiries_select ON enquiries FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS enquiries_insert ON enquiries;
CREATE POLICY enquiries_insert ON enquiries FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS enquiries_update ON enquiries;
CREATE POLICY enquiries_update ON enquiries FOR UPDATE
  USING (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS enquiries_delete ON enquiries;
CREATE POLICY enquiries_delete ON enquiries FOR DELETE
  USING (is_account_member(account_id, 'admin'));

DROP TRIGGER IF EXISTS set_updated_at ON enquiries;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON enquiries
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Attribution touches (first + subsequent preserved)
CREATE TABLE IF NOT EXISTS enquiry_attribution_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  enquiry_id UUID NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
  is_first_touch BOOLEAN NOT NULL DEFAULT false,
  marketing_platform TEXT,
  communication_channel TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  utm_content TEXT,
  utm_term TEXT,
  landing_page TEXT,
  referrer TEXT,
  gclid TEXT,
  fbclid TEXT,
  msclkid TEXT,
  ctwa_clid TEXT,
  meta_ad_id TEXT,
  meta_adset_id TEXT,
  meta_campaign_id TEXT,
  site_id UUID,
  widget_id UUID,
  opaque_ref TEXT,
  raw JSONB NOT NULL DEFAULT '{}'::jsonb,
  event_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS enquiry_attr_enquiry_idx
  ON enquiry_attribution_events (enquiry_id, event_at);
CREATE INDEX IF NOT EXISTS enquiry_attr_account_idx
  ON enquiry_attribution_events (account_id);

ALTER TABLE enquiry_attribution_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS enquiry_attr_select ON enquiry_attribution_events;
CREATE POLICY enquiry_attr_select ON enquiry_attribution_events FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS enquiry_attr_insert ON enquiry_attribution_events;
CREATE POLICY enquiry_attr_insert ON enquiry_attribution_events FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

-- ------------------------------------------------------------
-- Universal CRM destinations + durable outbox (Slice C foundation)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_destinations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  method TEXT NOT NULL DEFAULT 'POST' CHECK (method IN ('POST', 'PUT', 'PATCH')),
  create_url TEXT NOT NULL,
  update_url TEXT,
  auth_type TEXT NOT NULL DEFAULT 'none'
    CHECK (auth_type IN ('none', 'bearer', 'api_key', 'basic')),
  -- AES-GCM encrypted JSON blob for secrets (token/password/api key)
  auth_secret TEXT,
  headers JSONB NOT NULL DEFAULT '{}'::jsonb,
  field_mappings JSONB NOT NULL DEFAULT '[]'::jsonb,
  static_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  response_id_path TEXT DEFAULT 'id',
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS crm_destinations_account_idx
  ON crm_destinations (account_id);

ALTER TABLE crm_destinations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS crm_destinations_select ON crm_destinations;
CREATE POLICY crm_destinations_select ON crm_destinations FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS crm_destinations_insert ON crm_destinations;
CREATE POLICY crm_destinations_insert ON crm_destinations FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS crm_destinations_update ON crm_destinations;
CREATE POLICY crm_destinations_update ON crm_destinations FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS crm_destinations_delete ON crm_destinations;
CREATE POLICY crm_destinations_delete ON crm_destinations FOR DELETE
  USING (is_account_member(account_id, 'admin'));

DROP TRIGGER IF EXISTS set_updated_at ON crm_destinations;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON crm_destinations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TABLE IF NOT EXISTS crm_delivery_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  destination_id UUID NOT NULL REFERENCES crm_destinations(id) ON DELETE CASCADE,
  enquiry_id UUID NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
  operation TEXT NOT NULL CHECK (operation IN ('create', 'update')),
  idempotency_key TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'delivered', 'failed', 'dead')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 8,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lease_owner TEXT,
  lease_expires_at TIMESTAMPTZ,
  external_record_id TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (destination_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS crm_outbox_pending_idx
  ON crm_delivery_outbox (status, next_attempt_at)
  WHERE status IN ('pending', 'failed');

CREATE INDEX IF NOT EXISTS crm_outbox_account_idx
  ON crm_delivery_outbox (account_id);

ALTER TABLE crm_delivery_outbox ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS crm_outbox_select ON crm_delivery_outbox;
CREATE POLICY crm_outbox_select ON crm_delivery_outbox FOR SELECT
  USING (is_account_member(account_id));

-- Writes go through service-role workers / admin APIs.
DROP POLICY IF EXISTS crm_outbox_admin_write ON crm_delivery_outbox;
CREATE POLICY crm_outbox_admin_write ON crm_delivery_outbox FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP TRIGGER IF EXISTS set_updated_at ON crm_delivery_outbox;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON crm_delivery_outbox
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE enquiries
  ADD COLUMN IF NOT EXISTS external_crm_ids JSONB NOT NULL DEFAULT '{}'::jsonb;
