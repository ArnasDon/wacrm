# Phase 0: Complete Supabase → MongoDB Migration Inventory

> Generated directly from `supabase/migrations/*.sql` (68 files, `001`–`070`), `src/`, and `scripts/` on branch `feat/mongodb-mongoose-migration`.
> Every database object and code call site below has a planned MongoDB / Mongoose / Better Auth / Cloudinary / SSE / Nodemailer replacement.

## 1. Verified Counts & Discrepancies vs `SUPABASE_README.md`

| Item | `SUPABASE_README.md` | Verified in Code / SQL | Notes |
| --- | ---: | ---: | --- |
| Migration SQL files | 68 | **68** | Numbered `001`–`070` (skipping `050` and `056`) |
| Postgres tables | 37 | **37** | Mapped to 33 app collections (4 embedded) + Better Auth collections |
| Extensions | 2 | **2** | `uuid-ossp` → `crypto.randomUUID()`, `vector` → MongoDB Vector Search (`mongot` if self-hosted) |
| Custom enums | not counted | **1** | `account_role_enum ('owner', 'admin', 'agent', 'viewer')` → Mongoose string `enum` |
| Indexes (CREATE INDEX) | not counted | **86** | Recreated explicitly on Mongoose schemas + `db:indexes` script |
| SQL functions / RPCs | 22 app-called | **45 total SQL functions** | 21 `.rpc()` call sites invoking 22 RPC names (2 dynamic in `broadcast-delivery-lease.ts`) |
| Active triggers | "10+" | **27** | Counted after DROP/CREATE resolution across all 68 migrations |
| Active RLS policies | 76 *(only `017` counted)* | **113** | **Discrepancy:** `017` had 76 `CREATE POLICY` lines; later migrations added/replaced policies including `storage.objects` |
| GRANT / REVOKE statements | summarized | **122** | Replaced by app-layer auth/role checks + repository allow-lists |
| `.from(...)` calls | 429 | **429** across **123** files | Includes 1 storage `.from('avatars')` call in `profile-form.tsx` |
| `.rpc(...)` call sites | 22 | **21** call sites | Dynamic `fn` arg handles `acquire_broadcast_delivery_lease` + `renew_broadcast_delivery_lease` |
| `.channel(...)` calls | 7 | **7** | Replaced by authenticated SSE endpoint |
| `.storage` references | 3 buckets | **6** refs | Replaced by `src/lib/storage/cloudinary.ts` |
| `.auth.*` calls | not counted | **42** across **31** files | Replaced by Better Auth + Nodemailer |
| Realtime publication tables | 6 | **6** | `messages, conversations, message_reactions, flow_runs, member_presence, notifications` |

## 2. Extensions & Enums

| Kind | Name | Defined In | Planned Replacement |
| --- | --- | --- | --- |
| Extension | `uuid-ossp` (schema: `default`) | `001_initial_schema.sql` | Node.js `crypto.randomUUID()` for string `_id` |
| Extension | `vector` (schema: `default`) | `030_ai_knowledge.sql` | MongoDB Vector Search (`$vectorSearch`, 1536 dims, cosine); self-hosted requires `mongot` |
| Enum | `account_role_enum`: 'owner', 'admin', 'agent', 'viewer' | `017_account_sharing.sql` | Mongoose `{ type: String, enum: ['owner', 'admin', 'agent', 'viewer'] }` + TS union |

## 3. Storage Buckets

| Bucket | Limit (current) | Public | Path Pattern | Planned Cloudinary Replacement |
| --- | --- | --- | --- | --- |
| `avatars` | 2 MB | `false` (`069`) | `<user_id>/avatar-<ts>.<ext>` | `type: "authenticated"`, `resource_type: "image"`, logical key `avatars/<path>` in `media_assets` |
| `flow-media` | 16 MB *(Free plan caps img/raw at 10 MB — ask user)* | `false` (`069`) | `account-<account_id>/<ts>-<name>.<ext>` | `type: "authenticated"`, `image`/`video`/`raw` (audio→`video`), expiring `private_download_url` |
| `chat-media` | 16 MB *(Free plan caps img/raw at 10 MB — ask user)* | `false` (`069`) | `account-<account_id>/<ts>-<name>.<ext>` or Meta media ID | `type: "authenticated"`, originals without transforms, expiring `private_download_url` (15m UI / 24h Meta) |

## 4. Tables, Columns, Constraints, Foreign Keys & Indexes (All 37 Tables)

Note: `ALTER TABLE` statements from later migrations are listed directly under each table so no added column, dropped constraint, or `ON DELETE` change is missed.

### `account_invitations` → `account_invitations`
- **Created in:** `017_account_sharing.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE`
  - `token_hash TEXT NOT NULL UNIQUE`
  - `role account_role_enum NOT NULL CHECK (role <> 'owner')`
  - `created_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL`
  - `label TEXT`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `expires_at TIMESTAMPTZ NOT NULL`
  - `accepted_at TIMESTAMPTZ`
  - `accepted_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL`
- **Indexes (1):**
  - *(`017_account_sharing.sql`)* `idx_account_invitations_account_pending` (account_id, expires_at) WHERE accepted_at IS NULL

### `accounts` → `accounts`
- **Created in:** `017_account_sharing.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `name TEXT NOT NULL`
  - `owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (6):**
  - *(`021_account_default_currency.sql`)* `ADD COLUMN IF NOT EXISTS default_currency TEXT NOT NULL DEFAULT 'USD'`
  - *(`021_account_default_currency.sql`)* `DROP CONSTRAINT IF EXISTS accounts_default_currency_format`
  - *(`021_account_default_currency.sql`)* `ADD CONSTRAINT accounts_default_currency_format CHECK (default_currency ~ '^[A-Z]{3}$')`
  - *(`059_dashboard_overview.sql`)* `ADD COLUMN IF NOT EXISTS reply_target_minutes INTEGER NOT NULL DEFAULT 5`
  - *(`059_dashboard_overview.sql`)* `DROP CONSTRAINT IF EXISTS accounts_reply_target_minutes_range`
  - *(`059_dashboard_overview.sql`)* `ADD CONSTRAINT accounts_reply_target_minutes_range CHECK (reply_target_minutes BETWEEN 1 AND 1440)`
- **Indexes (1):**
  - *(`017_account_sharing.sql`)* **UNIQUE** `idx_accounts_one_per_owner` (owner_user_id)

### `ai_configs` → `ai_configs`
- **Created in:** `029_ai_reply.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
  - `account_id uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE`
  - `created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL`
  - `provider text NOT NULL CHECK (provider IN ('openai', 'anthropic'))`
  - `model text NOT NULL`
  - `api_key text NOT NULL`
  - `system_prompt text`
  - `is_active boolean NOT NULL DEFAULT false`
  - `auto_reply_enabled boolean NOT NULL DEFAULT false`
  - `auto_reply_max_per_conversation integer NOT NULL DEFAULT 3 CHECK (auto_reply_max_per_conversation BETWEEN 1 AND 20)`
  - `created_at timestamptz NOT NULL DEFAULT now()`
  - `updated_at timestamptz NOT NULL DEFAULT now()`
- **Subsequent `ALTER TABLE` changes (7):**
  - *(`030_ai_knowledge.sql`)* `ADD COLUMN IF NOT EXISTS embeddings_api_key text`
  - *(`033_ai_reply_polish.sql`)* `ADD COLUMN IF NOT EXISTS handoff_agent_id uuid REFERENCES auth.users(id) ON DELETE SET NULL`
  - *(`046_ai_openai_compatible.sql`)* `ADD COLUMN IF NOT EXISTS base_url text`
  - *(`046_ai_openai_compatible.sql`)* `DROP CONSTRAINT IF EXISTS ai_configs_provider_check`
  - *(`046_ai_openai_compatible.sql`)* `ADD CONSTRAINT ai_configs_provider_check CHECK (provider IN ('openai', 'anthropic', 'openai_compatible'))`
  - *(`046_ai_openai_compatible.sql`)* `DROP CONSTRAINT IF EXISTS ai_configs_openai_compatible_base_url_check`
  - *(`046_ai_openai_compatible.sql`)* `ADD CONSTRAINT ai_configs_openai_compatible_base_url_check CHECK ( provider <> 'openai_compatible' OR (base_url IS NOT NULL AND btrim(base_url) <> '') )`

### `ai_knowledge_chunks` → `ai_knowledge_chunks`
- **Created in:** `030_ai_knowledge.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
  - `document_id uuid NOT NULL REFERENCES ai_knowledge_documents(id) ON DELETE CASCADE`
  - `account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE`
  - `chunk_index integer NOT NULL DEFAULT 0`
  - `content text NOT NULL`
  - `fts tsvector GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED`
  - `embedding vector(1536)`
  - `created_at timestamptz NOT NULL DEFAULT now()`
- **Indexes (4):**
  - *(`030_ai_knowledge.sql`)* `ai_knowledge_chunks_account_id_idx` (account_id)
  - *(`030_ai_knowledge.sql`)* `ai_knowledge_chunks_document_id_idx` (document_id)
  - *(`030_ai_knowledge.sql`)* `ai_knowledge_chunks_fts_idx` USING gin (fts)
  - *(`030_ai_knowledge.sql`)* `ai_knowledge_chunks_embedding_idx` USING hnsw (embedding vector_cosine_ops)

### `ai_knowledge_documents` → `ai_knowledge_documents`
- **Created in:** `030_ai_knowledge.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
  - `account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE`
  - `created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL`
  - `title text NOT NULL`
  - `content text NOT NULL`
  - `created_at timestamptz NOT NULL DEFAULT now()`
  - `updated_at timestamptz NOT NULL DEFAULT now()`
- **Indexes (1):**
  - *(`030_ai_knowledge.sql`)* `ai_knowledge_documents_account_id_idx` (account_id)

### `ai_usage_log` → `ai_usage_log`
- **Created in:** `033_ai_reply_polish.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
  - `account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE`
  - `conversation_id uuid REFERENCES conversations(id) ON DELETE SET NULL`
  - `mode text NOT NULL CHECK (mode IN ('auto_reply', 'draft'))`
  - `provider text NOT NULL CHECK (provider IN ('openai', 'anthropic'))`
  - `model text NOT NULL`
  - `prompt_tokens integer NOT NULL DEFAULT 0`
  - `completion_tokens integer NOT NULL DEFAULT 0`
  - `total_tokens integer NOT NULL DEFAULT 0`
  - `created_at timestamptz NOT NULL DEFAULT now()`
- **Subsequent `ALTER TABLE` changes (2):**
  - *(`046_ai_openai_compatible.sql`)* `DROP CONSTRAINT IF EXISTS ai_usage_log_provider_check`
  - *(`046_ai_openai_compatible.sql`)* `ADD CONSTRAINT ai_usage_log_provider_check CHECK (provider IN ('openai', 'anthropic', 'openai_compatible'))`
- **Indexes (1):**
  - *(`033_ai_reply_polish.sql`)* `idx_ai_usage_log_account_created` (account_id, created_at DESC)

### `api_keys` → `api_keys`
- **Created in:** `026_api_keys.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
  - `account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE`
  - `created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL`
  - `name text NOT NULL`
  - `key_prefix text NOT NULL`
  - `key_hash text NOT NULL UNIQUE`
  - `scopes text[] NOT NULL DEFAULT '{}'`
  - `last_used_at timestamptz`
  - `expires_at timestamptz`
  - `revoked_at timestamptz`
  - `created_at timestamptz NOT NULL DEFAULT now()`
- **Indexes (2):**
  - *(`026_api_keys.sql`)* `api_keys_account_id_idx` (account_id)
  - *(`026_api_keys.sql`)* `api_keys_key_hash_idx` (key_hash)

### `automation_logs` → `automation_logs`
- **Created in:** `006_automations.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `automation_id UUID NOT NULL REFERENCES automations(id) ON DELETE CASCADE`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL`
  - `trigger_event TEXT NOT NULL`
  - `steps_executed JSONB NOT NULL DEFAULT '[]'::jsonb`
  - `status TEXT NOT NULL CHECK (status IN ('success', 'partial', 'failed'))`
  - `error_message TEXT`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (2):**
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
- **Indexes (3):**
  - *(`006_automations.sql`)* `idx_automation_logs_automation` (automation_id, created_at DESC)
  - *(`006_automations.sql`)* `idx_automation_logs_user` (user_id)
  - *(`017_account_sharing.sql`)* `idx_automation_logs_account` (account_id)

### `automation_pending_executions` → `automation_pending_executions`
- **Created in:** `006_automations.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `automation_id UUID NOT NULL REFERENCES automations(id) ON DELETE CASCADE`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL`
  - `log_id UUID REFERENCES automation_logs(id) ON DELETE CASCADE`
  - `parent_step_id UUID REFERENCES automation_steps(id) ON DELETE SET NULL`
  - `branch TEXT CHECK (branch IN ('yes', 'no'))`
  - `next_step_position INTEGER NOT NULL`
  - `context JSONB NOT NULL DEFAULT '{}'::jsonb`
  - `status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed'))`
  - `run_at TIMESTAMPTZ NOT NULL`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (6):**
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
  - *(`045_automation_wait_for_reply.sql`)* `DROP CONSTRAINT IF EXISTS automation_pending_executions_status_check`
  - *(`045_automation_wait_for_reply.sql`)* `ADD CONSTRAINT automation_pending_executions_status_check CHECK (status IN ( 'pending', 'running', 'done', 'failed', 'awaiting_reply', 'expired', 'superseded' ))`
  - *(`051_automation_pending_integrity.sql`)* `ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ`
  - *(`051_automation_pending_integrity.sql`)* `ADD COLUMN IF NOT EXISTS parked_step_id UUID`
- **Indexes (5):**
  - *(`006_automations.sql`)* `idx_automation_pending_due` (run_at) WHERE status = 'pending'
  - *(`017_account_sharing.sql`)* `idx_automation_pending_account` (account_id)
  - *(`045_automation_wait_for_reply.sql`)* `idx_automation_pending_awaiting_reply` (account_id, contact_id) WHERE status = 'awaiting_reply'
  - *(`051_automation_pending_integrity.sql`)* `idx_automation_pending_stalled` (claimed_at) WHERE status = 'running'
  - *(`065_one_pending_wait_per_contact_step.sql`)* **UNIQUE** `uq_automation_pending_wait_per_contact_step` (automation_id, contact_id, parked_step_id) WHERE status = 'pending'

### `automation_steps` → `EMBEDDED -> automations.steps[] (keep stable step IDs)`
- **Created in:** `006_automations.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `automation_id UUID NOT NULL REFERENCES automations(id) ON DELETE CASCADE`
  - `parent_step_id UUID REFERENCES automation_steps(id) ON DELETE CASCADE`
  - `branch TEXT CHECK (branch IN ('yes', 'no'))`
  - `step_type TEXT NOT NULL`
  - `step_config JSONB NOT NULL DEFAULT '{}'::jsonb`
  - `position INTEGER NOT NULL`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Indexes (2):**
  - *(`006_automations.sql`)* `idx_automation_steps_automation_id` (automation_id, position)
  - *(`006_automations.sql`)* `idx_automation_steps_parent` (parent_step_id) WHERE parent_step_id IS NOT NULL

### `automations` → `automations`
- **Created in:** `006_automations.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `name TEXT NOT NULL`
  - `description TEXT`
  - `trigger_type TEXT NOT NULL`
  - `trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb`
  - `is_active BOOLEAN NOT NULL DEFAULT FALSE`
  - `execution_count INTEGER NOT NULL DEFAULT 0`
  - `last_executed_at TIMESTAMPTZ`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (2):**
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
- **Indexes (4):**
  - *(`006_automations.sql`)* `idx_automations_user_id` (user_id)
  - *(`006_automations.sql`)* `idx_automations_active_trigger` (trigger_type) WHERE is_active = TRUE
  - *(`017_account_sharing.sql`)* `idx_automations_account` (account_id)
  - *(`020_account_sharing_followups.sql`)* `idx_automations_account_active_trigger` (account_id, trigger_type) WHERE is_active = TRUE

### `broadcast_recipients` → `broadcast_recipients`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `broadcast_id UUID NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE`
  - `contact_id UUID NOT NULL REFERENCES contacts(id)`
  - `status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'delivered', 'read', 'replied', 'failed'))`
  - `sent_at TIMESTAMPTZ`
  - `delivered_at TIMESTAMPTZ`
  - `read_at TIMESTAMPTZ`
  - `replied_at TIMESTAMPTZ`
  - `error_message TEXT`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (5):**
  - *(`003_broadcast_recipient_wamid.sql`)* `ADD COLUMN IF NOT EXISTS whatsapp_message_id TEXT`
  - *(`004_contact_delete_set_null.sql`)* `ALTER COLUMN contact_id DROP NOT NULL`
  - *(`004_contact_delete_set_null.sql`)* `DROP CONSTRAINT broadcast_recipients_contact_id_fkey`
  - *(`004_contact_delete_set_null.sql`)* `ADD CONSTRAINT broadcast_recipients_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE SET NULL`
  - *(`038_broadcast_resume.sql`)* `ADD COLUMN IF NOT EXISTS template_params JSONB`
- **Indexes (4):**
  - *(`001_initial_schema.sql`)* `idx_broadcast_recipients_broadcast` (broadcast_id)
  - *(`003_broadcast_recipient_wamid.sql`)* **UNIQUE** `idx_broadcast_recipients_wamid` (whatsapp_message_id) WHERE whatsapp_message_id IS NOT NULL
  - *(`003_broadcast_recipient_wamid.sql`)* `idx_broadcast_recipients_broadcast_status` (broadcast_id, status)
  - *(`038_broadcast_resume.sql`)* `idx_broadcast_recipients_broadcast_status` (broadcast_id, status)

### `broadcasts` → `broadcasts`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `name TEXT NOT NULL`
  - `template_name TEXT NOT NULL`
  - `template_language TEXT NOT NULL DEFAULT 'en_US'`
  - `template_variables JSONB`
  - `audience_filter JSONB`
  - `scheduled_at TIMESTAMPTZ`
  - `status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'failed'))`
  - `total_recipients INTEGER DEFAULT 0`
  - `sent_count INTEGER DEFAULT 0`
  - `delivered_count INTEGER DEFAULT 0`
  - `read_count INTEGER DEFAULT 0`
  - `replied_count INTEGER DEFAULT 0`
  - `failed_count INTEGER DEFAULT 0`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
  - `updated_at TIMESTAMPTZ DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (4):**
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
  - *(`038_broadcast_resume.sql`)* `ADD COLUMN IF NOT EXISTS delivery_locked_at TIMESTAMPTZ`
  - *(`058_engine_race_gaps.sql`)* `ADD COLUMN IF NOT EXISTS delivery_lease_until TIMESTAMPTZ`
- **Indexes (1):**
  - *(`017_account_sharing.sql`)* `idx_broadcasts_account` (account_id)

### `contact_custom_values` → `EMBEDDED -> contacts.customValues{}`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE`
  - `custom_field_id UUID NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE`
  - `value TEXT`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
  - `UNIQUE(contact_id, custom_field_id)`

### `contact_notes` → `contact_notes`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `note_text TEXT NOT NULL`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (2):**
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
- **Indexes (1):**
  - *(`017_account_sharing.sql`)* `idx_contact_notes_account` (account_id)

### `contact_tags` → `EMBEDDED -> contacts.tagIds[]`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE`
  - `tag_id UUID NOT NULL REFERENCES tags(id) ON DELETE CASCADE`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
  - `UNIQUE(contact_id, tag_id)`
- **Indexes (2):**
  - *(`001_initial_schema.sql`)* `idx_contact_tags_contact` (contact_id)
  - *(`001_initial_schema.sql`)* `idx_contact_tags_tag` (tag_id)

### `contacts` → `contacts`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `phone TEXT NOT NULL`
  - `name TEXT`
  - `email TEXT`
  - `company TEXT`
  - `avatar_url TEXT`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
  - `updated_at TIMESTAMPTZ DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (7):**
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
  - *(`022_contact_phone_dedup.sql`)* `ADD COLUMN IF NOT EXISTS phone_normalized TEXT GENERATED ALWAYS AS (regexp_replace(phone, '\D', '', 'g')) STORED`
  - *(`040_contact_business_scoped_user_id.sql`)* `ADD COLUMN IF NOT EXISTS wa_user_id TEXT, ADD COLUMN IF NOT EXISTS wa_parent_user_id TEXT, ADD COLUMN IF NOT EXISTS wa_username TEXT`
  - *(`063_contact_referral_source.sql`)* `ADD COLUMN IF NOT EXISTS referral_source JSONB, ADD COLUMN IF NOT EXISTS referral_received_at TIMESTAMPTZ`
  - *(`063_contact_referral_source.sql`)* `DROP CONSTRAINT IF EXISTS contacts_referral_source_shape`
  - *(`063_contact_referral_source.sql`)* `ADD CONSTRAINT contacts_referral_source_shape CHECK ( referral_source IS NULL OR ( jsonb_typeof(referral_source) = 'object' AND octet_length(referral_source::text) <= 16384 ) )`
- **Indexes (6):**
  - *(`001_initial_schema.sql`)* `idx_contacts_user_id` (user_id)
  - *(`001_initial_schema.sql`)* `idx_contacts_phone` (phone)
  - *(`017_account_sharing.sql`)* `idx_contacts_account` (account_id)
  - *(`022_contact_phone_dedup.sql`)* **UNIQUE** `idx_contacts_account_phone_normalized` (account_id, phone_normalized) WHERE phone_normalized <> ''
  - *(`040_contact_business_scoped_user_id.sql`)* **UNIQUE** `idx_contacts_account_wa_user_id` (account_id, wa_user_id) WHERE wa_user_id IS NOT NULL
  - *(`063_contact_referral_source.sql`)* `idx_contacts_account_referral_received` (account_id, referral_received_at) WHERE referral_source IS NOT NULL

### `conversations` → `conversations`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE`
  - `status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'closed'))`
  - `assigned_agent_id UUID`
  - `last_message_text TEXT`
  - `last_message_at TIMESTAMPTZ`
  - `unread_count INTEGER DEFAULT 0`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
  - `updated_at TIMESTAMPTZ DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (7):**
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
  - *(`029_ai_reply.sql`)* `ADD COLUMN IF NOT EXISTS ai_autoreply_disabled boolean NOT NULL DEFAULT false`
  - *(`029_ai_reply.sql`)* `ADD COLUMN IF NOT EXISTS ai_reply_count integer NOT NULL DEFAULT 0`
  - *(`033_ai_reply_polish.sql`)* `ADD COLUMN IF NOT EXISTS ai_handoff_summary text`
  - *(`054_webhook_status_integrity.sql`)* `ADD COLUMN IF NOT EXISTS first_inbound_at TIMESTAMPTZ`
  - *(`059_dashboard_overview.sql`)* `ADD COLUMN IF NOT EXISTS last_inbound_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS last_reply_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ`
- **Indexes (7):**
  - *(`001_initial_schema.sql`)* `idx_conversations_user_id` (user_id)
  - *(`001_initial_schema.sql`)* `idx_conversations_contact_id` (contact_id)
  - *(`017_account_sharing.sql`)* `idx_conversations_account` (account_id)
  - *(`036_conversation_contact_dedup.sql`)* **UNIQUE** `idx_conversations_account_contact` (account_id, contact_id)
  - *(`059_dashboard_overview.sql`)* `idx_conversations_account_created` (account_id, created_at)
  - *(`059_dashboard_overview.sql`)* `idx_conversations_account_closed` (account_id, closed_at) WHERE closed_at IS NOT NULL
  - *(`059_dashboard_overview.sql`)* `idx_conversations_account_awaiting` (account_id, last_inbound_at) WHERE status <> 'closed' AND last_inbound_at IS NOT NULL

### `custom_fields` → `custom_fields`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `field_name TEXT NOT NULL`
  - `field_type TEXT NOT NULL DEFAULT 'text'`
  - `field_options JSONB`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (2):**
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
- **Indexes (1):**
  - *(`017_account_sharing.sql`)* `idx_custom_fields_account` (account_id)

### `deals` → `deals`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `pipeline_id UUID NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE`
  - `stage_id UUID NOT NULL REFERENCES pipeline_stages(id)`
  - `contact_id UUID NOT NULL REFERENCES contacts(id)`
  - `conversation_id UUID REFERENCES conversations(id)`
  - `title TEXT NOT NULL`
  - `value NUMERIC(12,2) NOT NULL DEFAULT 0`
  - `currency TEXT DEFAULT 'USD'`
  - `notes TEXT`
  - `expected_close_date DATE`
  - `status TEXT DEFAULT 'active'`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
  - `updated_at TIMESTAMPTZ DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (10):**
  - *(`002_pipelines_enhancements.sql`)* `ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES profiles(id) ON DELETE SET NULL`
  - *(`002_pipelines_enhancements.sql`)* `ALTER COLUMN status SET DEFAULT 'open'`
  - *(`002_pipelines_enhancements.sql`)* `DROP CONSTRAINT deals_status_check`
  - *(`002_pipelines_enhancements.sql`)* `ADD CONSTRAINT deals_status_check CHECK (status IN ('open', 'won', 'lost'))`
  - *(`004_contact_delete_set_null.sql`)* `ALTER COLUMN contact_id DROP NOT NULL`
  - *(`004_contact_delete_set_null.sql`)* `DROP CONSTRAINT deals_contact_id_fkey`
  - *(`004_contact_delete_set_null.sql`)* `ADD CONSTRAINT deals_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE SET NULL`
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
  - *(`059_dashboard_overview.sql`)* `ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ`
- **Indexes (5):**
  - *(`001_initial_schema.sql`)* `idx_deals_pipeline` (pipeline_id)
  - *(`001_initial_schema.sql`)* `idx_deals_stage` (stage_id)
  - *(`002_pipelines_enhancements.sql`)* `idx_deals_assigned_to` (assigned_to)
  - *(`017_account_sharing.sql`)* `idx_deals_account` (account_id)
  - *(`059_dashboard_overview.sql`)* `idx_deals_account_closed` (account_id, closed_at) WHERE closed_at IS NOT NULL

### `flow_nodes` → `EMBEDDED -> flows.nodes[] (keep stable node IDs)`
- **Created in:** `010_flows.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `flow_id UUID NOT NULL REFERENCES flows(id) ON DELETE CASCADE`
  - `node_key TEXT NOT NULL`
  - `node_type TEXT NOT NULL CHECK (node_type IN ( 'start', 'send_buttons', 'send_list', 'send_message', 'collect_input', 'condition', 'set_tag', 'handoff', 'http_fetch', 'end' ))`
  - `config JSONB NOT NULL DEFAULT '{}'::jsonb`
  - `position_x INTEGER NOT NULL DEFAULT 0`
  - `position_y INTEGER NOT NULL DEFAULT 0`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `UNIQUE (flow_id, node_key)`
- **Subsequent `ALTER TABLE` changes (2):**
  - *(`016_flow_media.sql`)* `DROP CONSTRAINT IF EXISTS flow_nodes_node_type_check`
  - *(`016_flow_media.sql`)* `ADD CONSTRAINT flow_nodes_node_type_check CHECK (node_type IN ( 'start', 'send_buttons', 'send_list', 'send_message', 'send_media', 'collect_input', 'condition', 'set_tag', 'handoff', 'http_fetch', 'end' ))`
- **Indexes (1):**
  - *(`010_flows.sql`)* `idx_flow_nodes_flow` (flow_id)

### `flow_run_events` → `flow_run_events`
- **Created in:** `010_flows.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `flow_run_id UUID NOT NULL REFERENCES flow_runs(id) ON DELETE CASCADE`
  - `event_type TEXT NOT NULL CHECK (event_type IN ( 'started', 'node_entered', 'message_sent', 'reply_received', 'fallback_fired', 'handoff', 'timeout', 'error', 'completed' ))`
  - `node_key TEXT`
  - `payload JSONB NOT NULL DEFAULT '{}'::jsonb`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Indexes (2):**
  - *(`010_flows.sql`)* `idx_flow_run_events_run_type` (flow_run_id, event_type)
  - *(`010_flows.sql`)* `idx_flow_run_events_run_time` (flow_run_id, created_at DESC)

### `flow_runs` → `flow_runs`
- **Created in:** `010_flows.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `flow_id UUID NOT NULL REFERENCES flows(id) ON DELETE CASCADE`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL`
  - `conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL`
  - `status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ( 'active', 'completed', 'handed_off', 'timed_out', 'paused_by_agent', 'failed' ))`
  - `current_node_key TEXT`
  - `last_prompt_message_id UUID REFERENCES messages(id) ON DELETE SET NULL`
  - `vars JSONB NOT NULL DEFAULT '{}'::jsonb`
  - `reprompt_count INTEGER NOT NULL DEFAULT 0`
  - `started_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `last_advanced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `ended_at TIMESTAMPTZ`
  - `end_reason TEXT`
- **Subsequent `ALTER TABLE` changes (5):**
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
  - *(`052_flow_run_integrity.sql`)* `DROP CONSTRAINT IF EXISTS flow_runs_status_check`
  - *(`052_flow_run_integrity.sql`)* `ADD CONSTRAINT flow_runs_status_check CHECK (status IN ( 'active', 'completed', 'handed_off', 'timed_out', 'paused_by_agent', 'cancelled', 'failed' ))`
  - *(`052_flow_run_integrity.sql`)* `ADD COLUMN IF NOT EXISTS transition_seq INTEGER NOT NULL DEFAULT 0`
- **Indexes (5):**
  - *(`010_flows.sql`)* **UNIQUE** `idx_one_active_run_per_contact` (user_id, contact_id) WHERE status = 'active'
  - *(`010_flows.sql`)* `idx_flow_runs_active_advanced` (last_advanced_at) WHERE status = 'active'
  - *(`010_flows.sql`)* `idx_flow_runs_flow_started` (flow_id, started_at DESC)
  - *(`017_account_sharing.sql`)* `idx_flow_runs_account` (account_id)
  - *(`017_account_sharing.sql`)* **UNIQUE** `idx_one_active_run_per_contact` (account_id, contact_id) WHERE status = 'active'

### `flows` → `flows`
- **Created in:** `010_flows.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `name TEXT NOT NULL`
  - `description TEXT`
  - `status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived'))`
  - `trigger_type TEXT NOT NULL CHECK (trigger_type IN ('keyword', 'first_inbound_message', 'manual'))`
  - `trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb`
  - `entry_node_id TEXT`
  - `fallback_policy JSONB NOT NULL DEFAULT '{"on_unknown_reply":"reprompt","max_reprompts":2,"on_timeout_hours":24,"on_exhaust":"handoff"}'::jsonb`
  - `execution_count INTEGER NOT NULL DEFAULT 0`
  - `last_executed_at TIMESTAMPTZ`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (2):**
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
- **Indexes (3):**
  - *(`010_flows.sql`)* `idx_flows_active_trigger` (user_id, trigger_type) WHERE status = 'active'
  - *(`017_account_sharing.sql`)* `idx_flows_account` (account_id)
  - *(`020_account_sharing_followups.sql`)* `idx_flows_account_active` (account_id) WHERE status = 'active'

### `member_presence` → `member_presence`
- **Created in:** `024_member_presence.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE`
  - `account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE`
  - `status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'away'))`
  - `last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- **Indexes (1):**
  - *(`024_member_presence.sql`)* `member_presence_account_idx` (account_id)

### `message_reactions` → `message_reactions`
- **Created in:** `009_message_actions.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE`
  - `conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE`
  - `actor_type TEXT NOT NULL CHECK (actor_type IN ('customer', 'agent'))`
  - `actor_id UUID`
  - `emoji TEXT NOT NULL`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `UNIQUE (message_id, actor_type, actor_id)`
- **Indexes (3):**
  - *(`009_message_actions.sql`)* `idx_message_reactions_conversation` (conversation_id)
  - *(`009_message_actions.sql`)* `idx_message_reactions_message` (message_id)
  - *(`054_webhook_status_integrity.sql`)* **UNIQUE** `idx_message_reactions_one_agent_reaction` (message_id) WHERE actor_type = 'agent'

### `message_templates` → `message_templates`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `name TEXT NOT NULL`
  - `category TEXT NOT NULL DEFAULT 'Marketing' CHECK (category IN ('Marketing', 'Utility', 'Authentication'))`
  - `language TEXT DEFAULT 'en_US'`
  - `header_type TEXT CHECK (header_type IN ('text', 'image', 'video', 'document'))`
  - `header_content TEXT`
  - `body_text TEXT NOT NULL`
  - `footer_text TEXT`
  - `buttons JSONB`
  - `status TEXT DEFAULT 'Draft' CHECK (status IN ('Draft', 'Pending', 'Approved', 'Rejected'))`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
  - `updated_at TIMESTAMPTZ DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (8):**
  - *(`014_message_templates_meta_integration.sql`)* `ADD COLUMN IF NOT EXISTS sample_values JSONB, ADD COLUMN IF NOT EXISTS meta_template_id TEXT, ADD COLUMN IF NOT EXISTS rejection_reason TEXT, ADD COLUMN IF NOT EXISTS quality_score TEXT, ADD COLUMN IF NOT EXISTS header_handle TEXT, ADD COLUMN IF NOT EXISTS header_media_url TEXT, ADD COLUMN IF NOT EXISTS submission_error TEXT, ADD COLUMN IF NOT EXISTS last_submitted_at TIMESTAMPTZ`
  - *(`014_message_templates_meta_integration.sql`)* `ADD CONSTRAINT message_templates_quality_score_check CHECK (quality_score IS NULL OR quality_score IN ('GREEN', 'YELLOW', 'RED'))`
  - *(`014_message_templates_meta_integration.sql`)* `DROP CONSTRAINT ' || quote_ident(conname) FROM pg_constraint c WHERE c.conrelid = 'message_templates'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) ILIKE '%status%Draft%Pending%Approved%Rejected%' LIMIT 1 )`
  - *(`014_message_templates_meta_integration.sql`)* `ADD CONSTRAINT message_templates_status_meta_check CHECK (status IN ( 'DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED', 'IN_APPEAL', 'PENDING_DELETION' ))`
  - *(`014_message_templates_meta_integration.sql`)* `ALTER COLUMN status SET DEFAULT 'DRAFT'`
  - *(`014_message_templates_meta_integration.sql`)* `ADD CONSTRAINT message_templates_buttons_shape_check CHECK ( buttons IS NULL OR ( jsonb_typeof(buttons) = 'array' AND jsonb_array_length(buttons) <= 10 ) )`
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
- **Indexes (4):**
  - *(`014_message_templates_meta_integration.sql`)* **UNIQUE** `message_templates_user_name_language_key` (user_id, name, language)
  - *(`014_message_templates_meta_integration.sql`)* `idx_message_templates_meta_template_id` (meta_template_id) WHERE meta_template_id IS NOT NULL
  - *(`017_account_sharing.sql`)* `idx_message_templates_account` (account_id)
  - *(`057_message_templates_account_unique.sql`)* **UNIQUE** `message_templates_account_name_language_key` (account_id, name, language)

### `messages` → `messages`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE`
  - `sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'agent', 'bot'))`
  - `sender_id UUID`
  - `content_type TEXT NOT NULL DEFAULT 'text' CHECK (content_type IN ('text', 'image', 'document', 'audio', 'video', 'location', 'template'))`
  - `content_text TEXT`
  - `media_url TEXT`
  - `template_name TEXT`
  - `message_id TEXT`
  - `status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sending', 'sent', 'delivered', 'read', 'failed'))`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (8):**
  - *(`009_message_actions.sql`)* `ADD COLUMN IF NOT EXISTS reply_to_message_id UUID REFERENCES messages(id) ON DELETE SET NULL`
  - *(`010_flows.sql`)* `DROP CONSTRAINT IF EXISTS messages_content_type_check`
  - *(`010_flows.sql`)* `ADD CONSTRAINT messages_content_type_check CHECK (content_type IN ( 'text', 'image', 'document', 'audio', 'video', 'location', 'template', 'interactive' ))`
  - *(`010_flows.sql`)* `ADD COLUMN IF NOT EXISTS interactive_reply_id TEXT`
  - *(`033_ai_reply_polish.sql`)* `ADD COLUMN IF NOT EXISTS ai_generated boolean NOT NULL DEFAULT false`
  - *(`035_interactive_messages.sql`)* `ADD COLUMN IF NOT EXISTS interactive_payload JSONB`
  - *(`039_inbound_media_mirror.sql`)* `ADD COLUMN IF NOT EXISTS media_type TEXT`
  - *(`042_message_failure_reason.sql`)* `ADD COLUMN IF NOT EXISTS error_code INTEGER, ADD COLUMN IF NOT EXISTS error_title TEXT, ADD COLUMN IF NOT EXISTS error_details TEXT`
- **Indexes (5):**
  - *(`001_initial_schema.sql`)* `idx_messages_conversation` (conversation_id)
  - *(`001_initial_schema.sql`)* `idx_messages_message_id` (message_id)
  - *(`009_message_actions.sql`)* `idx_messages_reply_to` (reply_to_message_id) WHERE reply_to_message_id IS NOT NULL
  - *(`037_webhook_broadcast_reliability.sql`)* **UNIQUE** `idx_messages_conversation_message_id` (conversation_id, message_id)
  - *(`059_dashboard_overview.sql`)* `idx_messages_conversation_created` (conversation_id, created_at)

### `notifications` → `notifications`
- **Created in:** `027_notifications.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `type TEXT NOT NULL DEFAULT 'conversation_assigned' CHECK (type IN ('conversation_assigned'))`
  - `conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE`
  - `contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL`
  - `actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL`
  - `title TEXT NOT NULL`
  - `body TEXT`
  - `read_at TIMESTAMPTZ`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (1):**
  - *(`027_notifications.sql`)* `REPLICA IDENTITY FULL`
- **Indexes (2):**
  - *(`027_notifications.sql`)* `idx_notifications_user_created` (user_id, created_at DESC)
  - *(`027_notifications.sql`)* `idx_notifications_user_unread` (user_id) WHERE read_at IS NULL

### `pending_message_statuses` → `pending_message_statuses`
- **Created in:** `054_webhook_status_integrity.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE`
  - `wamid TEXT NOT NULL`
  - `status TEXT NOT NULL`
  - `error_code INTEGER`
  - `error_title TEXT`
  - `error_details TEXT`
  - `status_at TIMESTAMPTZ`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `CONSTRAINT pending_message_statuses_account_wamid_status_key UNIQUE (account_id, wamid, status)`
- **Indexes (1):**
  - *(`054_webhook_status_integrity.sql`)* `idx_pending_message_statuses_created_at` (created_at)

### `pipeline_stages` → `pipeline_stages`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `pipeline_id UUID NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE`
  - `name TEXT NOT NULL`
  - `position INTEGER NOT NULL DEFAULT 0`
  - `color TEXT NOT NULL DEFAULT '#3b82f6'`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
- **Indexes (1):**
  - *(`001_initial_schema.sql`)* `idx_pipeline_stages_pipeline` (pipeline_id)

### `pipelines` → `pipelines`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `name TEXT NOT NULL`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (2):**
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
- **Indexes (1):**
  - *(`017_account_sharing.sql`)* `idx_pipelines_account` (account_id)

### `profiles` → `profiles`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `full_name TEXT NOT NULL`
  - `email TEXT NOT NULL`
  - `avatar_url TEXT`
  - `role TEXT DEFAULT 'user'`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
  - `updated_at TIMESTAMPTZ DEFAULT NOW()`
  - `UNIQUE(user_id)`
- **Subsequent `ALTER TABLE` changes (4):**
  - *(`011_profile_beta_features.sql`)* `ADD COLUMN IF NOT EXISTS beta_features TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]`
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE, ADD COLUMN IF NOT EXISTS account_role account_role_enum`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_role SET NOT NULL`
- **Indexes (1):**
  - *(`017_account_sharing.sql`)* `idx_profiles_account_role` (account_id, account_role)

### `quick_replies` → `quick_replies`
- **Created in:** `035_interactive_messages.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `title TEXT NOT NULL`
  - `kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'interactive'))`
  - `content_text TEXT`
  - `interactive_payload JSONB`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (2):**
  - *(`048_quick_reply_content_matches_kind.sql`)* `DROP CONSTRAINT IF EXISTS quick_replies_content_matches_kind`
  - *(`048_quick_reply_content_matches_kind.sql`)* `ADD CONSTRAINT quick_replies_content_matches_kind CHECK ( (kind = 'text' AND content_text IS NOT NULL AND btrim(content_text) <> '') OR (kind = 'interactive' AND interactive_payload IS NOT NULL) ) NOT VALID`
- **Indexes (1):**
  - *(`035_interactive_messages.sql`)* `idx_quick_replies_account` (account_id)

### `tags` → `tags`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `name TEXT NOT NULL`
  - `color TEXT NOT NULL DEFAULT '#3b82f6'`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
- **Subsequent `ALTER TABLE` changes (2):**
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
- **Indexes (1):**
  - *(`017_account_sharing.sql`)* `idx_tags_account` (account_id)

### `webhook_endpoints` → `webhook_endpoints`
- **Created in:** `028_webhook_endpoints.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
  - `account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE`
  - `created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL`
  - `url text NOT NULL`
  - `secret text NOT NULL`
  - `events text[] NOT NULL DEFAULT '{}'`
  - `is_active boolean NOT NULL DEFAULT true`
  - `last_delivery_at timestamptz`
  - `failure_count integer NOT NULL DEFAULT 0`
  - `created_at timestamptz NOT NULL DEFAULT now()`
- **Indexes (1):**
  - *(`028_webhook_endpoints.sql`)* `webhook_endpoints_account_id_idx` (account_id)

### `whatsapp_config` → `whatsapp_configs`
- **Created in:** `001_initial_schema.sql` | **RLS Enabled:** Yes
- **Columns & table-level constraints (initial `CREATE TABLE`):**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
  - `phone_number_id TEXT NOT NULL`
  - `waba_id TEXT`
  - `access_token TEXT NOT NULL`
  - `verify_token TEXT`
  - `status TEXT NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected', 'disconnected'))`
  - `connected_at TIMESTAMPTZ`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`
  - `updated_at TIMESTAMPTZ DEFAULT NOW()`
  - `UNIQUE(user_id)`
- **Subsequent `ALTER TABLE` changes (8):**
  - *(`013_whatsapp_config_phone_number_id_unique.sql`)* `ADD CONSTRAINT whatsapp_config_phone_number_id_key UNIQUE (phone_number_id)`
  - *(`015_whatsapp_config_registration.sql`)* `ADD COLUMN IF NOT EXISTS registered_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS subscribed_apps_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS last_registration_error TEXT`
  - *(`017_account_sharing.sql`)* `ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE`
  - *(`017_account_sharing.sql`)* `ALTER COLUMN account_id SET NOT NULL`
  - *(`017_account_sharing.sql`)* `DROP CONSTRAINT IF EXISTS whatsapp_config_user_id_key`
  - *(`017_account_sharing.sql`)* `ADD CONSTRAINT whatsapp_config_account_id_key UNIQUE (account_id)`
  - *(`039_inbound_media_mirror.sql`)* `ADD COLUMN IF NOT EXISTS mirror_inbound_media BOOLEAN NOT NULL DEFAULT TRUE`
  - *(`070_whatsapp_config_app_secret_binding.sql`)* `ADD COLUMN IF NOT EXISTS app_secret_binding TEXT`
- **Indexes (2):**
  - *(`015_whatsapp_config_registration.sql`)* `idx_whatsapp_config_registered_at` (registered_at) WHERE registered_at IS NULL
  - *(`017_account_sharing.sql`)* `idx_whatsapp_config_account` (account_id)

## 5. SQL Functions & RPCs (All 45 Functions)

| Function | Latest Migration | SECDEF | Signature | Planned Replacement |
| --- | --- | :---: | --- | --- |
| `_bcast_bump` | `005_broadcast_counts_incremental.sql` | Yes | `(bid UUID, col TEXT, delta INT)` → `VOID` | Internal repo helper `bumpBroadcastCounter()` using atomic `$inc` inside transaction |
| `_bcast_cols_for_status` | `005_broadcast_counts_incremental.sql` | No | `(s TEXT)` → `TEXT[]` | Internal pure TS helper mapping recipient status → counter field names |
| `acquire_broadcast_delivery_lease` | `058_engine_race_gaps.sql` | Yes | `(p_broadcast_id UUID)` → `TIMESTAMPTZ` | Atomic `Broadcast.findOneAndUpdate` claiming lock token when null/stale |
| `broadcast_delivery_in_flight` | `058_engine_race_gaps.sql` | No | `(p_broadcast_id UUID)` → `BOOLEAN` | `Broadcast.exists({ _id, deliveryLockedAt: { $gte: staleCutoff } })` |
| `broadcast_recipient_aggregate_trigger` | `005_broadcast_counts_incremental.sql` | Yes | `()` → `TRIGGER` | Transactional status update + `$inc` on `broadcasts` (idempotent on repeated webhooks) |
| `bump_conversation_on_inbound` | `037_webhook_broadcast_reliability.sql` | Yes | `(p_conversation_id UUID, p_last_message_text TEXT)` → `VOID` | Atomic `Conversation.findOneAndUpdate` (`$inc: { unreadCount: 1 }`, `$set` preview/timestamps) |
| `claim_ai_reply_slot` | `053_ai_reply_integrity.sql` | Yes | `(conversation_id uuid, max_replies integer)` → `boolean` | Atomic conditional `Conversation.findOneAndUpdate` checking all current cap/handoff/mode guards |
| `create_broadcast_with_recipients` | `049_broadcast_params_jsonb.sql` | Yes | `(p_account_id UUID, p_user_id UUID, p_name TEXT, p_template_name TEXT, p_templ...)` → `TABLE(broadcast_id UUID, recipient_id UUID, contact_id UUID)` | `withTransaction`: insert `Broadcast` + `BroadcastRecipient.insertMany` |
| `dashboard_overview` | `068_deals_same_account_pipeline.sql` | Yes | `(p_days INTEGER, p_tz TEXT DEFAULT 'UTC')` → `JSONB` | Timezone-aware MongoDB aggregation pipeline (`$facet`, `$dateTrunc` w/ `timezone`) in `dashboard.repo.ts` |
| `detach_member_to_personal_account` | `061_leave_account.sql` | Yes | `(p_user_id UUID, p_account_id UUID)` → `UUID` | Shared transactional service helper used by `leave_account` and `remove_account_member` |
| `enforce_account_identity_columns` | `047_account_membership_integrity.sql` | No | `()` → `TRIGGER` | Field allow-list DTOs + immutable field rules in `account.repo.ts` |
| `enforce_conversation_assignee_membership` | `055_authz_membership_holes.sql` | Yes | `()` → `TRIGGER` | Service check verifying assignee `Profile` belongs to same `accountId` |
| `enforce_deal_pipeline_account` | `068_deals_same_account_pipeline.sql` | Yes | `()` → `TRIGGER` | Service check in `deal.repo.ts` verifying pipeline/stage belong to same `accountId` |
| `enforce_profile_privilege_columns` | `055_authz_membership_holes.sql` | No | `()` → `TRIGGER` | Field allow-list DTOs forbidding user edits to `accountId`, `accountRole`, `role` |
| `filter_contacts_by_tags` | `062_filter_contacts_by_phone_country.sql` | No | `(p_tag_ids UUID[], p_search TEXT DEFAULT NULL, p_limit INT DEFAULT 25, p_offse...)` → `TABLE (contact contacts, total_count BIGINT)` | `Contact.find({ accountId, tagIds: { $all }, phoneNormalized: escapedRegex })` |
| `handle_new_user` | `017_account_sharing.sql` | Yes | `()` → `TRIGGER` | Retry-safe Better Auth signup hook creating personal `Account` + `Profile` in transaction |
| `increment_automation_execution_count` | `007_automations_increment_counter.sql` | Yes | `(p_automation_id UUID)` → `VOID` | Atomic `Automation.updateOne({ _id, accountId }, { $inc: { executionCount: 1 } })` |
| `increment_flow_execution_count` | `012_flows_increment_counter.sql` | Yes | `(p_flow_id UUID)` → `VOID` | Atomic `Flow.updateOne({ _id, accountId }, { $inc: { executionCount: 1 } })` |
| `is_account_member` | `017_account_sharing.sql` | Yes | `(target_account_id UUID, min_role account_role_enum DEFAULT 'viewer')` → `BOOLEAN` | Server-side `requireRole(minRole)` + mandatory `accountId` filter in repositories |
| `leave_account` | `061_leave_account.sql` | Yes | `()` → `UUID` | Transaction calling `detachMemberToPersonalAccount` (forbid owner leaving) |
| `list_timed_out_flow_runs` | `058_engine_race_gaps.sql` | Yes | `(p_now TIMESTAMPTZ, p_limit INTEGER)` → `TABLE ( id UUID, last_advanced_at TIMESTAMPTZ, fallback_policy JSONB )` | Named cron-sweep repo function `listTimedOutFlowRuns()` (commented exception to `accountId`) |
| `match_ai_knowledge_fts` | `053_ai_reply_integrity.sql` | Yes | `(p_account_id uuid, p_query text, p_match_count integer)` → `TABLE (id uuid, content text, rank real)` | MongoDB Search `$search` (lexical) filtered by `accountId` |
| `match_ai_knowledge_semantic` | `032_fix_ai_knowledge_membership.sql` | Yes | `(p_account_id uuid, p_query_embedding text, p_match_count integer)` → `TABLE (id uuid, content text, distance real)` | MongoDB Vector Search `$vectorSearch` (1536, cosine) filtered by `accountId` |
| `merge_duplicate_contacts` | `022_contact_phone_dedup.sql` | Yes | `()` → `INTEGER` | One-off migration/maintenance helper (no live data assumed; keep utility if needed) |
| `merge_duplicate_conversations` | `036_conversation_contact_dedup.sql` | Yes | `()` → `INTEGER` | One-off migration/maintenance helper (no live data assumed; keep utility if needed) |
| `normalize_storage_media_urls` | `069_private_storage_buckets.sql` | No | `()` → `TRIGGER` | Unnecessary post-migration; app stores logical `/api/media/<bucket>/<path>` directly |
| `notify_conversation_assigned` | `055_authz_membership_holes.sql` | Yes | `()` → `TRIGGER` | Explicit call to `notification.repo.createAssignmentNotification` on assignee change |
| `peek_invitation` | `019_invitation_rpcs.sql` | Yes | `(p_token_hash TEXT)` → `JSON` | Named public invite-peek repo function returning only `{ accountName, role }` |
| `recompute_broadcast_counts` | `005_broadcast_counts_incremental.sql` | No | `(bid UUID)` → `VOID` | Internal repo aggregation helper `recomputeBroadcastCounts(broadcastId)` |
| `record_webhook_failure` | `028_webhook_endpoints.sql` | Yes | `(endpoint_id uuid, max_failures int)` → `void` | Atomic `WebhookEndpoint.updateOne` (`$inc: { failureCount: 1 }`, `$set` error/timestamp) |
| `redeem_invitation` | `047_account_membership_integrity.sql` | Yes | `(p_token_hash TEXT)` → `UUID` | Transaction with atomic guarded update setting `acceptedAt` (prevents double-redeem) |
| `remove_account_member` | `061_leave_account.sql` | Yes | `(p_user_id UUID)` → `UUID` | Transaction enforcing role checks + calling `detachMemberToPersonalAccount` |
| `renew_broadcast_delivery_lease` | `058_engine_race_gaps.sql` | Yes | `(p_broadcast_id UUID, p_held TIMESTAMPTZ)` → `TIMESTAMPTZ` | Atomic `Broadcast.findOneAndUpdate` matching `_id` + `deliveryLockToken` |
| `replace_flow_graph` | `058_engine_race_gaps.sql` | Yes | `(p_flow_id UUID, p_nodes JSONB, p_flow JSONB)` → `INTEGER` | One atomic `Flow.findOneAndUpdate` replacing embedded `nodes[]` (keeping version/run checks) |
| `replace_flow_nodes` | `052_flow_run_integrity.sql` | Yes | `(p_flow_id UUID, p_nodes JSONB)` → `INTEGER` | Superseded by `replace_flow_graph` (single atomic update on embedded `flows.nodes[]`) |
| `set_member_role` | `047_account_membership_integrity.sql` | Yes | `(p_user_id UUID, p_new_role account_role_enum)` → `VOID` | Transaction verifying admin+/owner rules & preventing owner/self-escalation |
| `stamp_conversation_closed_at` | `059_dashboard_overview.sql` | No | `()` → `TRIGGER` | Explicit `closedAt` set/clear in `conversation.repo.ts` on status transition |
| `stamp_deal_closed_at` | `059_dashboard_overview.sql` | No | `()` → `TRIGGER` | Explicit `closedAt` set/clear in `deal.repo.ts` on stage/status transition |
| `storage_media_proxy_url` | `069_private_storage_buckets.sql` | No | `(url TEXT)` → `TEXT` | Pure TS helper `mediaProxyUrl()` in `src/lib/storage/media-ref.ts` |
| `touch_presence` | `024_member_presence.sql` | Yes | `(p_status TEXT DEFAULT 'online')` → `VOID` | `MemberPresence.updateOne({ accountId, userId }, { $set: { status, lastSeenAt } }, { upsert: true })` |
| `track_conversation_message_times` | `059_dashboard_overview.sql` | Yes | `()` → `TRIGGER` | Explicit `lastInboundAt` / `lastReplyAt` updates in `message.repo.ts` |
| `transfer_account_ownership` | `047_account_membership_integrity.sql` | Yes | `(p_new_owner_user_id UUID)` → `VOID` | Transaction demoting current owner, promoting target, updating `Account.ownerUserId` |
| `update_ai_configs_updated_at` | `029_ai_reply.sql` | No | `()` → `TRIGGER` | Mongoose `{ timestamps: true }` |
| `update_ai_knowledge_documents_updated_at` | `030_ai_knowledge.sql` | No | `()` → `TRIGGER` | Mongoose `{ timestamps: true }` |
| `update_updated_at_column` | `001_initial_schema.sql` | No | `()` → `TRIGGER` | Mongoose `{ timestamps: true }` |

## 6. Active Database Triggers (27)

| Table | Trigger | Timing / Event | Definition | Planned Replacement |
| --- | --- | --- | --- | --- |
| `accounts` | `enforce_account_identity_columns` | BEFORE UPDATE | `FOR EACH ROW EXECUTE FUNCTION public.enforce_account_identity_columns()` | Explicit DTO allow-list + same-account check in repo |
| `accounts` | `set_updated_at` | BEFORE UPDATE | `FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()` | Mongoose `{ timestamps: true }` |
| `ai_configs` | `ai_configs_updated_at` | BEFORE UPDATE | `FOR EACH ROW EXECUTE FUNCTION public.update_ai_configs_updated_at()` | Mongoose `{ timestamps: true }` |
| `ai_knowledge_documents` | `ai_knowledge_documents_updated_at` | BEFORE UPDATE | `FOR EACH ROW EXECUTE FUNCTION public.update_ai_knowledge_documents_updated_at()` | Mongoose `{ timestamps: true }` |
| `auth.users` | `on_auth_user_created` | AFTER INSERT | `FOR EACH ROW EXECUTE FUNCTION public.handle_new_user()` | Retry-safe Better Auth signup hook transaction |
| `automations` | `set_updated_at` | BEFORE UPDATE | `FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()` | Mongoose `{ timestamps: true }` |
| `broadcast_recipients` | `broadcast_recipients_aggregate` | AFTER INSERT OR UPDATE OR DELETE | `FOR EACH ROW EXECUTE FUNCTION public.broadcast_recipient_aggregate_trigger()` | Idempotent `$inc` inside broadcast webhook transaction |
| `broadcasts` | `set_updated_at` | BEFORE UPDATE | `FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()` | Mongoose `{ timestamps: true }` |
| `contacts` | `set_updated_at` | BEFORE UPDATE | `FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()` | Mongoose `{ timestamps: true }` |
| `conversations` | `conversations_stamp_closed_at` | BEFORE INSERT OR UPDATE OF status | `FOR EACH ROW EXECUTE FUNCTION public.stamp_conversation_closed_at()` | Explicit `closedAt` set/clear on status transition |
| `conversations` | `enforce_conversation_assignee_membership` | BEFORE INSERT OR UPDATE OF assigned_agent_id, account_id | `FOR EACH ROW EXECUTE FUNCTION public.enforce_conversation_assignee_membership()` | Explicit DTO allow-list + same-account check in repo |
| `conversations` | `on_conversation_assigned` | AFTER INSERT OR UPDATE OF assigned_agent_id | `FOR EACH ROW EXECUTE FUNCTION notify_conversation_assigned()` | `notification.repo.createAssignmentNotification` on assignee update |
| `conversations` | `set_updated_at` | BEFORE UPDATE | `FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()` | Mongoose `{ timestamps: true }` |
| `deals` | `deals_enforce_pipeline_account` | BEFORE INSERT OR UPDATE OF account_id, pipeline_id, stage_id | `FOR EACH ROW EXECUTE FUNCTION public.enforce_deal_pipeline_account()` | Explicit DTO allow-list + same-account check in repo |
| `deals` | `deals_stamp_closed_at` | BEFORE INSERT OR UPDATE OF status | `FOR EACH ROW EXECUTE FUNCTION public.stamp_deal_closed_at()` | Explicit `closedAt` set/clear on status transition |
| `deals` | `set_updated_at` | BEFORE UPDATE | `FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()` | Mongoose `{ timestamps: true }` |
| `flow_nodes` | `normalize_storage_media_urls` | BEFORE INSERT OR UPDATE OF config | `FOR EACH ROW EXECUTE FUNCTION public.normalize_storage_media_urls()` | Removed — app stores `/api/media/...` paths directly |
| `flows` | `set_updated_at` | BEFORE UPDATE | `FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()` | Mongoose `{ timestamps: true }` |
| `message_templates` | `normalize_storage_media_urls` | BEFORE INSERT OR UPDATE OF header_media_url | `FOR EACH ROW EXECUTE FUNCTION public.normalize_storage_media_urls()` | Removed — app stores `/api/media/...` paths directly |
| `message_templates` | `set_updated_at` | BEFORE UPDATE | `FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()` | Mongoose `{ timestamps: true }` |
| `messages` | `messages_track_conversation_times` | AFTER INSERT OR UPDATE OF status | `FOR EACH ROW EXECUTE FUNCTION public.track_conversation_message_times()` | Explicit `lastInboundAt`/`lastReplyAt` update in `message.repo.ts` |
| `messages` | `normalize_storage_media_urls` | BEFORE INSERT OR UPDATE OF media_url | `FOR EACH ROW EXECUTE FUNCTION public.normalize_storage_media_urls()` | Removed — app stores `/api/media/...` paths directly |
| `profiles` | `enforce_profile_privilege_columns` | BEFORE INSERT OR UPDATE | `FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_privilege_columns()` | Explicit DTO allow-list + same-account check in repo |
| `profiles` | `normalize_storage_media_urls` | BEFORE INSERT OR UPDATE OF avatar_url | `FOR EACH ROW EXECUTE FUNCTION public.normalize_storage_media_urls()` | Removed — app stores `/api/media/...` paths directly |
| `profiles` | `set_updated_at` | BEFORE UPDATE | `FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()` | Mongoose `{ timestamps: true }` |
| `quick_replies` | `set_updated_at` | BEFORE UPDATE | `FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()` | Mongoose `{ timestamps: true }` |
| `whatsapp_config` | `set_updated_at` | BEFORE UPDATE | `FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()` | Mongoose `{ timestamps: true }` |

## 7. Active RLS Policies (113)

> **Invariant #5:** Reproduce every rule below in server-side route guards (`requireRole`) + mandatory `accountId` repository filters + field allow-lists (including per-user rules on `notifications` and `avatars`).

| Table | Policy Name | Migration | Rule (`FOR` / `TO` / `USING` / `WITH CHECK`) | Server-Side Replacement |
| --- | --- | --- | --- | --- |
| `account_invitations` | `account_invitations_modify` | `017_account_sharing.sql` | `FOR ALL USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `account_invitations` | `account_invitations_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `accounts` | `accounts_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(id))` | Repository `accountId` scope + `requireRole` |
| `accounts` | `accounts_update` | `017_account_sharing.sql` | `FOR UPDATE USING (is_account_member(id, 'admin')) WITH CHECK (is_account_member(id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `ai_configs` | `ai_configs_delete` | `029_ai_reply.sql` | `FOR DELETE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `ai_configs` | `ai_configs_insert` | `029_ai_reply.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `ai_configs` | `ai_configs_select` | `029_ai_reply.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `ai_configs` | `ai_configs_update` | `029_ai_reply.sql` | `FOR UPDATE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `ai_knowledge_chunks` | `ai_knowledge_chunks_delete` | `030_ai_knowledge.sql` | `FOR DELETE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `ai_knowledge_chunks` | `ai_knowledge_chunks_insert` | `030_ai_knowledge.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `ai_knowledge_chunks` | `ai_knowledge_chunks_select` | `030_ai_knowledge.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `ai_knowledge_chunks` | `ai_knowledge_chunks_update` | `030_ai_knowledge.sql` | `FOR UPDATE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `ai_knowledge_documents` | `ai_knowledge_documents_delete` | `030_ai_knowledge.sql` | `FOR DELETE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `ai_knowledge_documents` | `ai_knowledge_documents_insert` | `030_ai_knowledge.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `ai_knowledge_documents` | `ai_knowledge_documents_select` | `030_ai_knowledge.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `ai_knowledge_documents` | `ai_knowledge_documents_update` | `030_ai_knowledge.sql` | `FOR UPDATE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `ai_usage_log` | `ai_usage_log_select` | `033_ai_reply_polish.sql` | `FOR SELECT USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `api_keys` | `api_keys_delete` | `026_api_keys.sql` | `FOR DELETE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `api_keys` | `api_keys_insert` | `026_api_keys.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `api_keys` | `api_keys_select` | `026_api_keys.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `api_keys` | `api_keys_update` | `026_api_keys.sql` | `FOR UPDATE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `automation_logs` | `automation_logs_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `automation_steps` | `automation_steps_modify` | `017_account_sharing.sql` | `FOR ALL USING ( EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id, 'agent')) ) WITH CHECK ( EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id, 'agent')) )` | Repository `accountId` scope + `requireRole` |
| `automation_steps` | `automation_steps_select` | `017_account_sharing.sql` | `FOR SELECT USING ( EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id)) )` | Repository `accountId` scope + `requireRole` |
| `automations` | `automations_delete` | `017_account_sharing.sql` | `FOR DELETE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `automations` | `automations_insert` | `017_account_sharing.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `automations` | `automations_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `automations` | `automations_update` | `017_account_sharing.sql` | `FOR UPDATE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `broadcast_recipients` | `broadcast_recipients_modify` | `017_account_sharing.sql` | `FOR ALL USING ( EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id, 'agent')) ) WITH CHECK ( EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id, 'agent')) )` | Repository `accountId` scope + `requireRole` |
| `broadcast_recipients` | `broadcast_recipients_select` | `017_account_sharing.sql` | `FOR SELECT USING ( EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id)) )` | Repository `accountId` scope + `requireRole` |
| `broadcasts` | `broadcasts_delete` | `017_account_sharing.sql` | `FOR DELETE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `broadcasts` | `broadcasts_insert` | `017_account_sharing.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `broadcasts` | `broadcasts_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `broadcasts` | `broadcasts_update` | `017_account_sharing.sql` | `FOR UPDATE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `contact_custom_values` | `contact_custom_values_modify` | `017_account_sharing.sql` | `FOR ALL USING ( EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_custom_values.contact_id AND is_account_member(c.account_id, 'agent')) ) WITH CHECK ( EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_custom_values.contact_id AND is_account_member(c.account_id, 'agent')) )` | Repository `accountId` scope + `requireRole` |
| `contact_custom_values` | `contact_custom_values_select` | `017_account_sharing.sql` | `FOR SELECT USING ( EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_custom_values.contact_id AND is_account_member(c.account_id)) )` | Repository `accountId` scope + `requireRole` |
| `contact_notes` | `contact_notes_delete` | `017_account_sharing.sql` | `FOR DELETE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `contact_notes` | `contact_notes_insert` | `017_account_sharing.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `contact_notes` | `contact_notes_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `contact_notes` | `contact_notes_update` | `017_account_sharing.sql` | `FOR UPDATE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `contact_tags` | `contact_tags_modify` | `017_account_sharing.sql` | `FOR ALL USING ( EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id, 'agent')) ) WITH CHECK ( EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id, 'agent')) )` | Repository `accountId` scope + `requireRole` |
| `contact_tags` | `contact_tags_select` | `017_account_sharing.sql` | `FOR SELECT USING ( EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id)) )` | Repository `accountId` scope + `requireRole` |
| `contacts` | `contacts_delete` | `017_account_sharing.sql` | `FOR DELETE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `contacts` | `contacts_insert` | `017_account_sharing.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `contacts` | `contacts_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `contacts` | `contacts_update` | `017_account_sharing.sql` | `FOR UPDATE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `conversations` | `conversations_delete` | `017_account_sharing.sql` | `FOR DELETE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `conversations` | `conversations_insert` | `017_account_sharing.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `conversations` | `conversations_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `conversations` | `conversations_update` | `017_account_sharing.sql` | `FOR UPDATE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `custom_fields` | `custom_fields_delete` | `017_account_sharing.sql` | `FOR DELETE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `custom_fields` | `custom_fields_insert` | `017_account_sharing.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `custom_fields` | `custom_fields_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `custom_fields` | `custom_fields_update` | `017_account_sharing.sql` | `FOR UPDATE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `deals` | `deals_delete` | `017_account_sharing.sql` | `FOR DELETE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `deals` | `deals_insert` | `017_account_sharing.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `deals` | `deals_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `deals` | `deals_update` | `017_account_sharing.sql` | `FOR UPDATE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `flow_nodes` | `flow_nodes_modify` | `017_account_sharing.sql` | `FOR ALL USING ( EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id, 'agent')) ) WITH CHECK ( EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id, 'agent')) )` | Repository `accountId` scope + `requireRole` |
| `flow_nodes` | `flow_nodes_select` | `017_account_sharing.sql` | `FOR SELECT USING ( EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id)) )` | Repository `accountId` scope + `requireRole` |
| `flow_run_events` | `flow_run_events_select` | `017_account_sharing.sql` | `FOR SELECT USING ( EXISTS (SELECT 1 FROM flow_runs r WHERE r.id = flow_run_events.flow_run_id AND is_account_member(r.account_id)) )` | Repository `accountId` scope + `requireRole` |
| `flow_runs` | `flow_runs_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `flows` | `flows_delete` | `017_account_sharing.sql` | `FOR DELETE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `flows` | `flows_insert` | `017_account_sharing.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `flows` | `flows_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `flows` | `flows_update` | `017_account_sharing.sql` | `FOR UPDATE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `member_presence` | `member_presence_select` | `024_member_presence.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `message_reactions` | `message_reactions_modify` | `017_account_sharing.sql` | `FOR ALL USING ( EXISTS ( SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = message_reactions.message_id AND is_account_member(c.account_id, 'agent') ) ) WITH CHECK ( EXISTS ( SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = message_reactions.message_id AND is_account_member(c.account_id, 'agent') ) )` | Repository `accountId` scope + `requireRole` |
| `message_reactions` | `message_reactions_select` | `017_account_sharing.sql` | `FOR SELECT USING ( EXISTS ( SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = message_reactions.message_id AND is_account_member(c.account_id) ) )` | Repository `accountId` scope + `requireRole` |
| `message_templates` | `message_templates_delete` | `017_account_sharing.sql` | `FOR DELETE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `message_templates` | `message_templates_insert` | `017_account_sharing.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `message_templates` | `message_templates_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `message_templates` | `message_templates_update` | `017_account_sharing.sql` | `FOR UPDATE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `messages` | `messages_insert_own_agent` | `066_messages_agent_insert_only.sql` | `FOR INSERT TO authenticated WITH CHECK ( sender_type = 'agent' AND sender_id = auth.uid() AND EXISTS ( SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id AND is_account_member(c.account_id, 'agent') ) )` | Repository `accountId` scope + `requireRole` |
| `messages` | `messages_select` | `017_account_sharing.sql` | `FOR SELECT USING ( EXISTS (SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id AND is_account_member(c.account_id)) )` | Repository `accountId` scope + `requireRole` |
| `notifications` | `notifications_select` | `027_notifications.sql` | `FOR SELECT USING (auth.uid() = user_id)` | Filter by `accountId` + `userId`; update allow-list `readAt` only |
| `notifications` | `notifications_update` | `027_notifications.sql` | `FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)` | Filter by `accountId` + `userId`; update allow-list `readAt` only |
| `pipeline_stages` | `pipeline_stages_modify` | `017_account_sharing.sql` | `FOR ALL USING ( EXISTS (SELECT 1 FROM pipelines p WHERE p.id = pipeline_stages.pipeline_id AND is_account_member(p.account_id, 'admin')) ) WITH CHECK ( EXISTS (SELECT 1 FROM pipelines p WHERE p.id = pipeline_stages.pipeline_id AND is_account_member(p.account_id, 'admin')) )` | Repository `accountId` scope + `requireRole` |
| `pipeline_stages` | `pipeline_stages_select` | `017_account_sharing.sql` | `FOR SELECT USING ( EXISTS (SELECT 1 FROM pipelines p WHERE p.id = pipeline_stages.pipeline_id AND is_account_member(p.account_id)) )` | Repository `accountId` scope + `requireRole` |
| `pipelines` | `pipelines_delete` | `017_account_sharing.sql` | `FOR DELETE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `pipelines` | `pipelines_insert` | `017_account_sharing.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `pipelines` | `pipelines_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `pipelines` | `pipelines_update` | `017_account_sharing.sql` | `FOR UPDATE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `profiles` | `profiles_select` | `017_account_sharing.sql` | `FOR SELECT USING (auth.uid() = user_id OR is_account_member(account_id))` | Scoped to `userId` / `accountId`; disallow editing `accountId`, `accountRole`, `role` |
| `profiles` | `profiles_update` | `017_account_sharing.sql` | `FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)` | Scoped to `userId` / `accountId`; disallow editing `accountId`, `accountRole`, `role` |
| `quick_replies` | `quick_replies_delete` | `035_interactive_messages.sql` | `FOR DELETE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `quick_replies` | `quick_replies_insert` | `035_interactive_messages.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `quick_replies` | `quick_replies_select` | `035_interactive_messages.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `quick_replies` | `quick_replies_update` | `035_interactive_messages.sql` | `FOR UPDATE USING (is_account_member(account_id, 'agent'))` | Repository `accountId` scope + `requireRole` |
| `storage.objects` | `Members can delete chat media` | `055_authz_membership_holes.sql` | `FOR DELETE USING ( bucket_id = 'chat-media' AND EXISTS ( SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.account_role IN ('owner', 'admin', 'agent') AND ('account-' \|\| p.account_id::text) = (storage.foldername(name))[1] ) )` | Repository `accountId` scope + `requireRole` |
| `storage.objects` | `Members can delete flow media` | `055_authz_membership_holes.sql` | `FOR DELETE USING ( bucket_id = 'flow-media' AND EXISTS ( SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.account_role IN ('owner', 'admin', 'agent') AND ( ('account-' \|\| p.account_id::text) = (storage.foldername(name))[1] OR auth.uid()::text = (storage.foldername(name))[1] ) ) )` | Repository `accountId` scope + `requireRole` |
| `storage.objects` | `Members can read chat media` | `043_storage_scoped_select.sql` | `FOR SELECT TO authenticated USING ( bucket_id = 'chat-media' AND EXISTS ( SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND ('account-' \|\| p.account_id::text) = (storage.foldername(name))[1] ) )` | Repository `accountId` scope + `requireRole` |
| `storage.objects` | `Members can read flow media` | `043_storage_scoped_select.sql` | `FOR SELECT TO authenticated USING ( bucket_id = 'flow-media' AND ( EXISTS ( SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND ('account-' \|\| p.account_id::text) = (storage.foldername(name))[1] ) OR auth.uid()::text = (storage.foldername(name))[1] ) )` | Repository `accountId` scope + `requireRole` |
| `storage.objects` | `Members can update chat media` | `055_authz_membership_holes.sql` | `FOR UPDATE USING ( bucket_id = 'chat-media' AND EXISTS ( SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.account_role IN ('owner', 'admin', 'agent') AND ('account-' \|\| p.account_id::text) = (storage.foldername(name))[1] ) ) WITH CHECK ( bucket_id = 'chat-media' AND EXISTS ( SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.account_role IN ('owner', 'admin', 'agent') AND ('account-' \|\| p.account_id::text) = (storage.foldername(name))[1] ) )` | Repository `accountId` scope + `requireRole` |
| `storage.objects` | `Members can update flow media` | `055_authz_membership_holes.sql` | `FOR UPDATE USING ( bucket_id = 'flow-media' AND EXISTS ( SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.account_role IN ('owner', 'admin', 'agent') AND ( ('account-' \|\| p.account_id::text) = (storage.foldername(name))[1] OR auth.uid()::text = (storage.foldername(name))[1] ) ) ) WITH CHECK ( bucket_id = 'flow-media' AND EXISTS ( SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.account_role IN ('owner', 'admin', 'agent') AND ( ('account-' \|\| p.account_id::text) = (storage.foldername(name))[1] OR auth.uid()::text = (storage.foldername(name))[1] ) ) )` | Repository `accountId` scope + `requireRole` |
| `storage.objects` | `Members can upload chat media` | `055_authz_membership_holes.sql` | `FOR INSERT WITH CHECK ( bucket_id = 'chat-media' AND EXISTS ( SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.account_role IN ('owner', 'admin', 'agent') AND ('account-' \|\| p.account_id::text) = (storage.foldername(name))[1] ) )` | Repository `accountId` scope + `requireRole` |
| `storage.objects` | `Members can upload flow media` | `055_authz_membership_holes.sql` | `FOR INSERT WITH CHECK ( bucket_id = 'flow-media' AND EXISTS ( SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.account_role IN ('owner', 'admin', 'agent') AND ( ('account-' \|\| p.account_id::text) = (storage.foldername(name))[1] OR auth.uid()::text = (storage.foldername(name))[1] ) ) )` | Repository `accountId` scope + `requireRole` |
| `storage.objects` | `Users can delete their own avatar` | `008_profile_avatars_storage.sql` | `FOR DELETE USING ( bucket_id = 'avatars' AND auth.uid()::text = (storage.foldername(name))[1] )` | Repository `accountId` scope + `requireRole` |
| `storage.objects` | `Users can read their own avatar` | `043_storage_scoped_select.sql` | `FOR SELECT TO authenticated USING ( bucket_id = 'avatars' AND auth.uid()::text = (storage.foldername(name))[1] )` | Repository `accountId` scope + `requireRole` |
| `storage.objects` | `Users can update their own avatar` | `008_profile_avatars_storage.sql` | `FOR UPDATE USING ( bucket_id = 'avatars' AND auth.uid()::text = (storage.foldername(name))[1] )` | Repository `accountId` scope + `requireRole` |
| `storage.objects` | `Users can upload their own avatar` | `008_profile_avatars_storage.sql` | `FOR INSERT WITH CHECK ( bucket_id = 'avatars' AND auth.uid()::text = (storage.foldername(name))[1] )` | Repository `accountId` scope + `requireRole` |
| `tags` | `tags_delete` | `017_account_sharing.sql` | `FOR DELETE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `tags` | `tags_insert` | `017_account_sharing.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `tags` | `tags_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `tags` | `tags_update` | `017_account_sharing.sql` | `FOR UPDATE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `webhook_endpoints` | `webhook_endpoints_delete` | `028_webhook_endpoints.sql` | `FOR DELETE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `webhook_endpoints` | `webhook_endpoints_insert` | `028_webhook_endpoints.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `webhook_endpoints` | `webhook_endpoints_select` | `028_webhook_endpoints.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `webhook_endpoints` | `webhook_endpoints_update` | `028_webhook_endpoints.sql` | `FOR UPDATE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `whatsapp_config` | `whatsapp_config_delete` | `017_account_sharing.sql` | `FOR DELETE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `whatsapp_config` | `whatsapp_config_insert` | `017_account_sharing.sql` | `FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |
| `whatsapp_config` | `whatsapp_config_select` | `017_account_sharing.sql` | `FOR SELECT USING (is_account_member(account_id))` | Repository `accountId` scope + `requireRole` |
| `whatsapp_config` | `whatsapp_config_update` | `017_account_sharing.sql` | `FOR UPDATE USING (is_account_member(account_id, 'admin'))` | Repository `accountId` scope + `requireRole` |

## 8. SQL Grants & Revokes (122 statements)

Key access rules enforced in Postgres grants (notably `064_explicit_api_grants.sql`):
- `notifications`: `authenticated` may only `UPDATE (read_at)` → enforce via DTO allow-list `{ readAt }`.
- `pending_message_statuses`: `REVOKE ALL` from `anon`, `authenticated` → internal webhook/send repo only.
- All other tables: `authenticated` CRUD gated by RLS; `service_role` full access → enforced via API route auth + `requireRole` + `accountId`-scoped repositories.
- `SECURITY DEFINER` RPC execute grants restricted from `PUBLIC`/`anon` where internal → internal repo functions never exposed as HTTP routes.

<details><summary>Full list of all GRANT/REVOKE statements</summary>

- *(`007_automations_increment_counter.sql`)* `REVOKE ALL ON FUNCTION increment_automation_execution_count(UUID) FROM PUBLIC`
- *(`007_automations_increment_counter.sql`)* `REVOKE ALL ON FUNCTION increment_automation_execution_count(UUID) FROM anon`
- *(`007_automations_increment_counter.sql`)* `REVOKE ALL ON FUNCTION increment_automation_execution_count(UUID) FROM authenticated`
- *(`007_automations_increment_counter.sql`)* `GRANT EXECUTE ON FUNCTION increment_automation_execution_count(UUID) TO service_role`
- *(`012_flows_increment_counter.sql`)* `REVOKE ALL ON FUNCTION increment_flow_execution_count(UUID) FROM PUBLIC`
- *(`012_flows_increment_counter.sql`)* `REVOKE ALL ON FUNCTION increment_flow_execution_count(UUID) FROM anon`
- *(`012_flows_increment_counter.sql`)* `REVOKE ALL ON FUNCTION increment_flow_execution_count(UUID) FROM authenticated`
- *(`012_flows_increment_counter.sql`)* `GRANT EXECUTE ON FUNCTION increment_flow_execution_count(UUID) TO service_role`
- *(`017_account_sharing.sql`)* `GRANT EXECUTE ON FUNCTION is_account_member(UUID, account_role_enum) TO authenticated, service_role`
- *(`018_account_member_rpcs.sql`)* `REVOKE ALL ON FUNCTION public.set_member_role(UUID, account_role_enum) FROM PUBLIC`
- *(`018_account_member_rpcs.sql`)* `GRANT EXECUTE ON FUNCTION public.set_member_role(UUID, account_role_enum) TO authenticated`
- *(`018_account_member_rpcs.sql`)* `REVOKE ALL ON FUNCTION public.remove_account_member(UUID) FROM PUBLIC`
- *(`018_account_member_rpcs.sql`)* `GRANT EXECUTE ON FUNCTION public.remove_account_member(UUID) TO authenticated`
- *(`018_account_member_rpcs.sql`)* `REVOKE ALL ON FUNCTION public.transfer_account_ownership(UUID) FROM PUBLIC`
- *(`018_account_member_rpcs.sql`)* `GRANT EXECUTE ON FUNCTION public.transfer_account_ownership(UUID) TO authenticated`
- *(`019_invitation_rpcs.sql`)* `REVOKE ALL ON FUNCTION public.peek_invitation(TEXT) FROM PUBLIC`
- *(`019_invitation_rpcs.sql`)* `GRANT EXECUTE ON FUNCTION public.peek_invitation(TEXT) TO anon, authenticated`
- *(`019_invitation_rpcs.sql`)* `REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC`
- *(`019_invitation_rpcs.sql`)* `GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated`
- *(`022_contact_phone_dedup.sql`)* `REVOKE ALL ON FUNCTION public.merge_duplicate_contacts() FROM PUBLIC`
- *(`025_filter_contacts_by_tags.sql`)* `REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT) FROM PUBLIC`
- *(`025_filter_contacts_by_tags.sql`)* `GRANT EXECUTE ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT) TO authenticated`
- *(`027_notifications.sql`)* `REVOKE UPDATE ON notifications FROM authenticated`
- *(`027_notifications.sql`)* `GRANT UPDATE (read_at) ON notifications TO authenticated`
- *(`029_ai_reply.sql`)* `GRANT EXECUTE ON FUNCTION public.claim_ai_reply_slot(uuid, integer) TO service_role`
- *(`030_ai_knowledge.sql`)* `REVOKE ALL ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) FROM PUBLIC`
- *(`030_ai_knowledge.sql`)* `GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) TO authenticated, service_role`
- *(`030_ai_knowledge.sql`)* `REVOKE ALL ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer) FROM PUBLIC`
- *(`030_ai_knowledge.sql`)* `GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer) TO authenticated, service_role`
- *(`031_ai_reply_slot_grant.sql`)* `GRANT EXECUTE ON FUNCTION public.claim_ai_reply_slot(uuid, integer) TO service_role`
- *(`032_fix_ai_knowledge_membership.sql`)* `REVOKE ALL ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) FROM PUBLIC`
- *(`032_fix_ai_knowledge_membership.sql`)* `GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) TO authenticated, service_role`
- *(`032_fix_ai_knowledge_membership.sql`)* `REVOKE ALL ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer) FROM PUBLIC`
- *(`032_fix_ai_knowledge_membership.sql`)* `GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer) TO authenticated, service_role`
- *(`036_conversation_contact_dedup.sql`)* `REVOKE ALL ON FUNCTION public.merge_duplicate_conversations() FROM PUBLIC`
- *(`037_webhook_broadcast_reliability.sql`)* `REVOKE ALL ON FUNCTION public.bump_conversation_on_inbound(UUID, TEXT) FROM PUBLIC`
- *(`037_webhook_broadcast_reliability.sql`)* `REVOKE ALL ON FUNCTION public.bump_conversation_on_inbound(UUID, TEXT) FROM anon`
- *(`037_webhook_broadcast_reliability.sql`)* `REVOKE ALL ON FUNCTION public.bump_conversation_on_inbound(UUID, TEXT) FROM authenticated`
- *(`037_webhook_broadcast_reliability.sql`)* `GRANT EXECUTE ON FUNCTION public.bump_conversation_on_inbound(UUID, TEXT) TO service_role`
- *(`037_webhook_broadcast_reliability.sql`)* `REVOKE ALL ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[]) FROM PUBLIC`
- *(`037_webhook_broadcast_reliability.sql`)* `REVOKE ALL ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[]) FROM anon`
- *(`037_webhook_broadcast_reliability.sql`)* `REVOKE ALL ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[]) FROM authenticated`
- *(`037_webhook_broadcast_reliability.sql`)* `GRANT EXECUTE ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[]) TO service_role`
- *(`038_broadcast_resume.sql`)* `REVOKE ALL ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[], JSONB[]) FROM PUBLIC`
- *(`038_broadcast_resume.sql`)* `REVOKE ALL ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[], JSONB[]) FROM anon`
- *(`038_broadcast_resume.sql`)* `REVOKE ALL ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[], JSONB[]) FROM authenticated`
- *(`038_broadcast_resume.sql`)* `GRANT EXECUTE ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[], JSONB[]) TO service_role`
- *(`041_fix_broadcast_contact_id_ambiguity.sql`)* `REVOKE ALL ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[], JSONB[]) FROM PUBLIC`
- *(`041_fix_broadcast_contact_id_ambiguity.sql`)* `REVOKE ALL ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[], JSONB[]) FROM anon`
- *(`041_fix_broadcast_contact_id_ambiguity.sql`)* `REVOKE ALL ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[], JSONB[]) FROM authenticated`
- *(`041_fix_broadcast_contact_id_ambiguity.sql`)* `GRANT EXECUTE ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[], JSONB[]) TO service_role`
- *(`044_internal_definer_grants.sql`)* `REVOKE ALL ON FUNCTION public._bcast_bump(UUID, TEXT, INTEGER) FROM PUBLIC, anon, authenticated`
- *(`044_internal_definer_grants.sql`)* `GRANT EXECUTE ON FUNCTION public._bcast_bump(UUID, TEXT, INTEGER) TO service_role`
- *(`044_internal_definer_grants.sql`)* `REVOKE ALL ON FUNCTION public.recompute_broadcast_counts(UUID) FROM PUBLIC, anon, authenticated`
- *(`044_internal_definer_grants.sql`)* `GRANT EXECUTE ON FUNCTION public.recompute_broadcast_counts(UUID) TO service_role`
- *(`044_internal_definer_grants.sql`)* `REVOKE ALL ON FUNCTION public.claim_ai_reply_slot(UUID, INTEGER) FROM PUBLIC, anon, authenticated`
- *(`044_internal_definer_grants.sql`)* `GRANT EXECUTE ON FUNCTION public.claim_ai_reply_slot(UUID, INTEGER) TO service_role`
- *(`044_internal_definer_grants.sql`)* `REVOKE ALL ON FUNCTION public.record_webhook_failure(UUID, INTEGER) FROM PUBLIC, anon, authenticated`
- *(`044_internal_definer_grants.sql`)* `GRANT EXECUTE ON FUNCTION public.record_webhook_failure(UUID, INTEGER) TO service_role`
- *(`044_internal_definer_grants.sql`)* `REVOKE ALL ON FUNCTION public.merge_duplicate_contacts() FROM PUBLIC, anon, authenticated`
- *(`044_internal_definer_grants.sql`)* `GRANT EXECUTE ON FUNCTION public.merge_duplicate_contacts() TO service_role`
- *(`044_internal_definer_grants.sql`)* `REVOKE ALL ON FUNCTION public.merge_duplicate_conversations() FROM PUBLIC, anon, authenticated`
- *(`044_internal_definer_grants.sql`)* `GRANT EXECUTE ON FUNCTION public.merge_duplicate_conversations() TO service_role`
- *(`047_account_membership_integrity.sql`)* `REVOKE ALL ON FUNCTION public.set_member_role(UUID, account_role_enum) FROM PUBLIC`
- *(`047_account_membership_integrity.sql`)* `GRANT EXECUTE ON FUNCTION public.set_member_role(UUID, account_role_enum) TO authenticated`
- *(`047_account_membership_integrity.sql`)* `REVOKE ALL ON FUNCTION public.remove_account_member(UUID) FROM PUBLIC`
- *(`047_account_membership_integrity.sql`)* `GRANT EXECUTE ON FUNCTION public.remove_account_member(UUID) TO authenticated`
- *(`047_account_membership_integrity.sql`)* `REVOKE ALL ON FUNCTION public.transfer_account_ownership(UUID) FROM PUBLIC`
- *(`047_account_membership_integrity.sql`)* `GRANT EXECUTE ON FUNCTION public.transfer_account_ownership(UUID) TO authenticated`
- *(`047_account_membership_integrity.sql`)* `REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC`
- *(`047_account_membership_integrity.sql`)* `GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated`
- *(`049_broadcast_params_jsonb.sql`)* `REVOKE ALL ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[], JSONB) FROM PUBLIC`
- *(`049_broadcast_params_jsonb.sql`)* `REVOKE ALL ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[], JSONB) FROM anon`
- *(`049_broadcast_params_jsonb.sql`)* `REVOKE ALL ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[], JSONB) FROM authenticated`
- *(`049_broadcast_params_jsonb.sql`)* `GRANT EXECUTE ON FUNCTION public.create_broadcast_with_recipients(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, UUID[], JSONB) TO service_role`
- *(`052_flow_run_integrity.sql`)* `REVOKE ALL ON FUNCTION public.replace_flow_nodes(UUID, JSONB) FROM PUBLIC, anon`
- *(`052_flow_run_integrity.sql`)* `GRANT EXECUTE ON FUNCTION public.replace_flow_nodes(UUID, JSONB) TO authenticated, service_role`
- *(`053_ai_reply_integrity.sql`)* `REVOKE ALL ON FUNCTION public.claim_ai_reply_slot(UUID, INTEGER) FROM PUBLIC, anon, authenticated`
- *(`053_ai_reply_integrity.sql`)* `GRANT EXECUTE ON FUNCTION public.claim_ai_reply_slot(UUID, INTEGER) TO service_role`
- *(`053_ai_reply_integrity.sql`)* `REVOKE ALL ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) FROM PUBLIC`
- *(`053_ai_reply_integrity.sql`)* `GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) TO authenticated, service_role`
- *(`054_webhook_status_integrity.sql`)* `REVOKE ALL ON TABLE pending_message_statuses FROM anon, authenticated`
- *(`055_authz_membership_holes.sql`)* `REVOKE ALL ON FUNCTION public.enforce_conversation_assignee_membership() FROM PUBLIC, anon, authenticated`
- *(`055_authz_membership_holes.sql`)* `REVOKE ALL ON FUNCTION public.remove_account_member(UUID) FROM PUBLIC`
- *(`055_authz_membership_holes.sql`)* `GRANT EXECUTE ON FUNCTION public.remove_account_member(UUID) TO authenticated`
- *(`058_engine_race_gaps.sql`)* `REVOKE ALL ON FUNCTION public.replace_flow_graph(UUID, JSONB, JSONB) FROM PUBLIC, anon`
- *(`058_engine_race_gaps.sql`)* `GRANT EXECUTE ON FUNCTION public.replace_flow_graph(UUID, JSONB, JSONB) TO authenticated, service_role`
- *(`058_engine_race_gaps.sql`)* `REVOKE ALL ON FUNCTION public.list_timed_out_flow_runs(TIMESTAMPTZ, INTEGER) FROM PUBLIC, anon, authenticated`
- *(`058_engine_race_gaps.sql`)* `GRANT EXECUTE ON FUNCTION public.list_timed_out_flow_runs(TIMESTAMPTZ, INTEGER) TO service_role`
- *(`058_engine_race_gaps.sql`)* `REVOKE ALL ON FUNCTION public.acquire_broadcast_delivery_lease(UUID) FROM PUBLIC, anon`
- *(`058_engine_race_gaps.sql`)* `GRANT EXECUTE ON FUNCTION public.acquire_broadcast_delivery_lease(UUID) TO authenticated, service_role`
- *(`058_engine_race_gaps.sql`)* `REVOKE ALL ON FUNCTION public.renew_broadcast_delivery_lease(UUID, TIMESTAMPTZ) FROM PUBLIC, anon`
- *(`058_engine_race_gaps.sql`)* `GRANT EXECUTE ON FUNCTION public.renew_broadcast_delivery_lease(UUID, TIMESTAMPTZ) TO authenticated, service_role`
- *(`058_engine_race_gaps.sql`)* `REVOKE ALL ON FUNCTION public.broadcast_delivery_in_flight(UUID) FROM PUBLIC, anon`
- *(`058_engine_race_gaps.sql`)* `GRANT EXECUTE ON FUNCTION public.broadcast_delivery_in_flight(UUID) TO authenticated, service_role`
- *(`059_dashboard_overview.sql`)* `REVOKE ALL ON FUNCTION public.track_conversation_message_times() FROM PUBLIC, anon, authenticated`
- *(`059_dashboard_overview.sql`)* `REVOKE ALL ON FUNCTION public.dashboard_overview(INTEGER, TEXT) FROM PUBLIC, anon`
- *(`059_dashboard_overview.sql`)* `GRANT EXECUTE ON FUNCTION public.dashboard_overview(INTEGER, TEXT) TO authenticated`
- *(`061_leave_account.sql`)* `REVOKE ALL ON FUNCTION public.detach_member_to_personal_account(UUID, UUID) FROM PUBLIC, anon, authenticated`
- *(`061_leave_account.sql`)* `REVOKE ALL ON FUNCTION public.remove_account_member(UUID) FROM PUBLIC, anon`
- *(`061_leave_account.sql`)* `GRANT EXECUTE ON FUNCTION public.remove_account_member(UUID) TO authenticated`
- *(`061_leave_account.sql`)* `REVOKE ALL ON FUNCTION public.leave_account() FROM PUBLIC, anon`
- *(`061_leave_account.sql`)* `GRANT EXECUTE ON FUNCTION public.leave_account() TO authenticated`
- *(`062_filter_contacts_by_phone_country.sql`)* `REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) FROM PUBLIC`
- *(`062_filter_contacts_by_phone_country.sql`)* `REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) FROM anon`
- *(`062_filter_contacts_by_phone_country.sql`)* `GRANT EXECUTE ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) TO authenticated`
- *(`064_explicit_api_grants.sql`)* `GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role`
- *(`064_explicit_api_grants.sql`)* `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated`
- *(`064_explicit_api_grants.sql`)* `GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role`
- *(`064_explicit_api_grants.sql`)* `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role`
- *(`064_explicit_api_grants.sql`)* `REVOKE UPDATE ON notifications FROM authenticated`
- *(`064_explicit_api_grants.sql`)* `GRANT UPDATE (read_at) ON notifications TO authenticated`
- *(`064_explicit_api_grants.sql`)* `REVOKE ALL ON TABLE pending_message_statuses FROM anon, authenticated`
- *(`064_explicit_api_grants.sql`)* `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated`
- *(`064_explicit_api_grants.sql`)* `GRANT ALL ON TABLES TO service_role`
- *(`064_explicit_api_grants.sql`)* `GRANT USAGE, SELECT ON SEQUENCES TO authenticated, service_role`
- *(`066_messages_agent_insert_only.sql`)* `REVOKE UPDATE, DELETE ON messages FROM anon, authenticated`
- *(`067_whatsapp_config_identity_server_only.sql`)* `REVOKE INSERT, UPDATE ON whatsapp_config FROM anon, authenticated`
- *(`067_whatsapp_config_identity_server_only.sql`)* `GRANT UPDATE (mirror_inbound_media) ON whatsapp_config TO authenticated`
- *(`068_deals_same_account_pipeline.sql`)* `REVOKE ALL ON FUNCTION public.enforce_deal_pipeline_account() FROM PUBLIC, anon, authenticated`
- *(`068_deals_same_account_pipeline.sql`)* `REVOKE ALL ON FUNCTION public.dashboard_overview(INTEGER, TEXT) FROM PUBLIC, anon`
- *(`068_deals_same_account_pipeline.sql`)* `GRANT EXECUTE ON FUNCTION public.dashboard_overview(INTEGER, TEXT) TO authenticated`

</details>

## 9. Realtime Publication Tables & `.channel()` Call Sites

**Published tables:** `messages` (`001_initial_schema.sql`), `conversations` (`001_initial_schema.sql`), `message_reactions` (`009_message_actions.sql`), `flow_runs` (`010_flows.sql`), `member_presence` (`024_member_presence.sql`), `notifications` (`027_notifications.sql`)

| Channel Expression | File & Line | Planned SSE Replacement |
| --- | --- | --- |
| ``notifications-page:${accountId}`` | `src/app/(dashboard)/notifications/page.tsx:80` | SSE filtered by `accountId` + `userId` (post-commit publish, resync on reconnect) |
| ``reactions:${conversationId}`` | `src/components/inbox/message-thread.tsx:471` | SSE filtered by `accountId` (post-commit publish, resync on reconnect) |
| `"browser-notifications"` | `src/hooks/use-browser-notifications.ts:123` | SSE filtered by `accountId` + `userId` (post-commit publish, resync on reconnect) |
| ``presence:${accountId}`` | `src/hooks/use-presence.ts:84` | SSE filtered by `accountId` (post-commit publish, resync on reconnect) |
| `channelName` | `src/hooks/use-realtime.ts:48` | SSE filtered by `accountId` (post-commit publish, resync on reconnect) |
| `"total-unread-realtime"` | `src/hooks/use-total-unread.ts:48` | SSE filtered by `accountId` (post-commit publish, resync on reconnect) |
| ``notifications-unread-count:${accountId}`` | `src/hooks/use-unread-notifications.ts:40` | SSE filtered by `accountId` + `userId` (post-commit publish, resync on reconnect) |

## 10. Storage Call Sites (`.storage`)

| File & Line | Code | Planned Cloudinary Replacement |
| --- | --- | --- |
| `src/app/api/whatsapp/webhook/route.ts:1043` | `storage: supabaseAdmin().storage,` | `src/lib/storage/cloudinary.ts` (`type: "authenticated"`, expiring `private_download_url`) |
| `src/components/settings/profile-form.tsx:126` | `const { error: uploadError } = await supabase.storage` | `src/lib/storage/cloudinary.ts` (`type: "authenticated"`, expiring `private_download_url`) |
| `src/lib/storage/media-access.ts:35` | `.storage.from(bucket)` | `src/lib/storage/cloudinary.ts` (`type: "authenticated"`, expiring `private_download_url`) |
| `src/lib/storage/upload-media.ts:124` | `const { error: upErr } = await supabase.storage.from(bucket).upload(path, file, {` | `src/lib/storage/cloudinary.ts` (`type: "authenticated"`, expiring `private_download_url`) |
| `src/lib/storage/upload-media.ts:149` | `const { error } = await supabase.storage.from(bucket).remove([path]);` | `src/lib/storage/cloudinary.ts` (`type: "authenticated"`, expiring `private_download_url`) |
| `src/lib/whatsapp/mirror-inbound-media.ts:50` | `/** Service-role 'supabase.storage' — RLS is bypassed, MIME/size limits are not. */` | `src/lib/storage/cloudinary.ts` (`type: "authenticated"`, expiring `private_download_url`) |

## 11. Application `.rpc()` Call Sites (21)

| RPC Name | File & Line | Planned Replacement |
| --- | --- | --- |
| `<dynamic fn arg>` | `src/lib/whatsapp/broadcast-delivery-lease.ts:32` | `acquireBroadcastDeliveryLease` / `renewBroadcastDeliveryLease` atomic `findOneAndUpdate` |
| `broadcast_delivery_in_flight` | `src/lib/whatsapp/broadcast-delivery-lease.ts:80` | `Broadcast.exists({ _id, deliveryLockedAt: { $gte: staleCutoff } })` |
| `bump_conversation_on_inbound` | `src/app/api/whatsapp/webhook/route.ts:813` | Atomic `Conversation.findOneAndUpdate` (`$inc: { unreadCount: 1 }`, `$set` preview/timestamps) |
| `claim_ai_reply_slot` | `src/lib/ai/auto-reply.ts:199` | Atomic conditional `Conversation.findOneAndUpdate` checking all current cap/handoff/mode guards |
| `create_broadcast_with_recipients` | `src/lib/whatsapp/broadcast-core.ts:209` | `withTransaction`: insert `Broadcast` + `BroadcastRecipient.insertMany` |
| `dashboard_overview` | `src/lib/dashboard/overview.ts:181` | Timezone-aware MongoDB aggregation pipeline (`$facet`, `$dateTrunc` w/ `timezone`) in `dashboard.repo.ts` |
| `filter_contacts_by_tags` | `src/app/(dashboard)/contacts/page.tsx:153` | `Contact.find({ accountId, tagIds: { $all }, phoneNormalized: escapedRegex })` |
| `increment_automation_execution_count` | `src/lib/automations/engine.ts:470` | Atomic `Automation.updateOne({ _id, accountId }, { $inc: { executionCount: 1 } })` |
| `increment_flow_execution_count` | `src/lib/flows/engine.ts:1306` | Atomic `Flow.updateOne({ _id, accountId }, { $inc: { executionCount: 1 } })` |
| `leave_account` | `src/app/api/account/leave/route.ts:30` | Transaction calling `detachMemberToPersonalAccount` (forbid owner leaving) |
| `list_timed_out_flow_runs` | `src/app/api/flows/cron/route.ts:62` | Named cron-sweep repo function `listTimedOutFlowRuns()` (commented exception to `accountId`) |
| `match_ai_knowledge_fts` | `src/lib/ai/knowledge.ts:138` | MongoDB Search `$search` (lexical) filtered by `accountId` |
| `match_ai_knowledge_semantic` | `src/lib/ai/knowledge.ts:121` | MongoDB Vector Search `$vectorSearch` (1536, cosine) filtered by `accountId` |
| `peek_invitation` | `src/app/api/invitations/[token]/peek/route.ts:54` | Named public invite-peek repo function returning only `{ accountName, role }` |
| `record_webhook_failure` | `src/lib/webhooks/deliver.ts:152` | Atomic `WebhookEndpoint.updateOne` (`$inc: { failureCount: 1 }`, `$set` error/timestamp) |
| `redeem_invitation` | `src/app/api/invitations/[token]/redeem/route.ts:80` | Transaction with atomic guarded update setting `acceptedAt` (prevents double-redeem) |
| `remove_account_member` | `src/app/api/account/members/[userId]/route.ts:115` | Transaction enforcing role checks + calling `detachMemberToPersonalAccount` |
| `replace_flow_graph` | `src/app/api/flows/[id]/route.ts:152` | One atomic `Flow.findOneAndUpdate` replacing embedded `nodes[]` (keeping version/run checks) |
| `set_member_role` | `src/app/api/account/members/[userId]/route.ts:87` | Transaction verifying admin+/owner rules & preventing owner/self-escalation |
| `touch_presence` | `src/components/presence/presence-heartbeat.tsx:59` | `MemberPresence.updateOne({ accountId, userId }, { $set: { status, lastSeenAt } }, { upsert: true })` |
| `transfer_account_ownership` | `src/app/api/account/transfer-ownership/route.ts:87` | Transaction demoting current owner, promoting target, updating `Account.ownerUserId` |

## 12. Application `.auth.*` Call Sites (42)

| Method | File & Line | Planned Better Auth / Nodemailer Replacement |
| --- | --- | --- |
| `resetPasswordForEmail` | `src/app/(auth)/forgot-password/page.tsx:37` | Better Auth `forgetPassword` → Nodemailer hook (non-enumerating, rate-limited) |
| `signInWithPassword` | `src/app/(auth)/login/page.tsx:61` | Better Auth `signIn.email` |
| `getUser` | `src/app/(auth)/reset-password/page.tsx:50` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `updateUser` | `src/app/(auth)/reset-password/page.tsx:73` | Better Auth `changePassword` / `resetPassword` / `changeEmail` |
| `signUp` | `src/app/(auth)/signup/page.tsx:80` | Better Auth `signUp.email` + retry-safe account/profile transaction |
| `getSession` | `src/app/(dashboard)/broadcasts/new/page.tsx:87` | Better Auth `auth.api.getSession` / `useSession` |
| `getSession` | `src/app/(dashboard)/inbox/page.tsx:211` | Better Auth `auth.api.getSession` / `useSession` |
| `getSession` | `src/app/(dashboard)/pipelines/page.tsx:118` | Better Auth `auth.api.getSession` / `useSession` |
| `getSession` | `src/app/(dashboard)/pipelines/page.tsx:260` | Better Auth `auth.api.getSession` / `useSession` |
| `getUser` | `src/app/api/automations/route.ts:19` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `getUser` | `src/app/api/automations/route.ts:43` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `getUser` | `src/app/api/flows/[id]/activate/route.ts:44` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `getUser` | `src/app/api/flows/[id]/route.ts:36` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `getUser` | `src/app/api/flows/[id]/runs/route.ts:31` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `getUser` | `src/app/api/flows/route.ts:27` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `getUser` | `src/app/api/flows/templates/route.ts:22` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `getUser` | `src/app/api/invitations/[token]/redeem/route.ts:75` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `exchangeCodeForSession` | `src/app/auth/callback/route.ts:61` | Better Auth email verification / reset callback handler |
| `verifyOtp` | `src/app/auth/callback/route.ts:62` | Better Auth email verification / reset callback handler |
| `getUser` | `src/app/join/[token]/page.tsx:111` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `getUser` | `src/app/join/[token]/page.tsx:139` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `signOut` | `src/app/join/[token]/page.tsx:199` | Better Auth `signOut` / `revokeSessions` (global) |
| `getSession` | `src/components/contacts/contact-detail-view.tsx:271` | Better Auth `auth.api.getSession` / `useSession` |
| `getSession` | `src/components/contacts/contact-form.tsx:158` | Better Auth `auth.api.getSession` / `useSession` |
| `getSession` | `src/components/contacts/import-modal.tsx:217` | Better Auth `auth.api.getSession` / `useSession` |
| `getSession` | `src/components/inbox/contact-sidebar.tsx:143` | Better Auth `auth.api.getSession` / `useSession` |
| `getUser` | `src/components/inbox/template-picker.tsx:106` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `getSession` | `src/components/pipelines/deal-form.tsx:217` | Better Auth `auth.api.getSession` / `useSession` |
| `signInWithPassword` | `src/components/settings/password-form.tsx:56` | Better Auth `signIn.email` |
| `updateUser` | `src/components/settings/password-form.tsx:65` | Better Auth `changePassword` / `resetPassword` / `changeEmail` |
| `updateUser` | `src/components/settings/profile-form.tsx:160` | Better Auth `changePassword` / `resetPassword` / `changeEmail` |
| `signOut` | `src/components/settings/sessions-card.tsx:38` | Better Auth `signOut` / `revokeSessions` (global) |
| `getSession` | `src/hooks/use-auth.tsx:325` | Better Auth `auth.api.getSession` / `useSession` |
| `onAuthStateChange` | `src/hooks/use-auth.tsx:357` | Better Auth React session hook (`useSession`) |
| `signOut` | `src/hooks/use-auth.tsx:385` | Better Auth `signOut` / `revokeSessions` (global) |
| `getSession` | `src/hooks/use-broadcast-sending.ts:210` | Better Auth `auth.api.getSession` / `useSession` |
| `getSession` | `src/hooks/use-broadcast-sending.ts:307` | Better Auth `auth.api.getSession` / `useSession` |
| `getUser` | `src/lib/auth/account.ts:15` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `getUser` | `src/lib/auth/account.ts:115` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `getUser` | `src/lib/auth/session-user.ts:23` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `getUser` | `src/lib/storage/upload-media.ts:106` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |
| `getUser` | `src/middleware.ts:26` | Better Auth `auth.api.getSession` (server) / `useSession` (client) |

## 13. All `.from()` Call Sites (429 calls across 123 files)

| File | Layer | Targets (`line`) | Planned Replacement |
| --- | --- | --- | --- |
| `src/app/(dashboard)/automations/[id]/logs/page.tsx` | Browser → **New/existing API route** | `automations`:46, `automation_logs`:51 | Fetch `/api/...` route backed by repository |
| `src/app/(dashboard)/automations/page.tsx` | Browser → **New/existing API route** | `automations`:75 | Fetch `/api/...` route backed by repository |
| `src/app/(dashboard)/broadcasts/[id]/page.tsx` | Browser → **New/existing API route** | `broadcasts`:176, `broadcast_recipients`:187, `broadcasts`:296 | Fetch `/api/...` route backed by repository |
| `src/app/(dashboard)/broadcasts/new/page.tsx` | Browser → **New/existing API route** | `broadcasts`:98 | Fetch `/api/...` route backed by repository |
| `src/app/(dashboard)/broadcasts/page.tsx` | Browser → **New/existing API route** | `broadcasts`:77 | Fetch `/api/...` route backed by repository |
| `src/app/(dashboard)/contacts/page.tsx` | Browser → **New/existing API route** | `tags`:117, `contacts`:172, `contact_tags`:216, `contact_tags`:260, `contacts`:283, `contacts`:329 | Fetch `/api/...` route backed by repository |
| `src/app/(dashboard)/inbox/page.tsx` | Browser → **New/existing API route** | `conversations`:167, `profiles`:223, `whatsapp_config`:234, `conversations`:527 | Fetch `/api/...` route backed by repository |
| `src/app/(dashboard)/notifications/page.tsx` | Browser → **New/existing API route** | `notifications`:41, `profiles`:57, `contacts`:60, `notifications`:133, `notifications`:166 | Fetch `/api/...` route backed by repository |
| `src/app/(dashboard)/pipelines/page.tsx` | Browser → **New/existing API route** | `pipelines`:81, `pipeline_stages`:94, `deals`:106, `pipelines`:125, `pipeline_stages`:141, `deals`:227, `pipelines`:274, `pipeline_stages`:291 | Fetch `/api/...` route backed by repository |
| `src/app/api/account/api-keys/[id]/route.ts` | Server → **Repository** | `api_keys`:47 | Call `src/lib/db/repositories/*` |
| `src/app/api/account/api-keys/route.ts` | Server → **Repository** | `api_keys`:55, `api_keys`:130 | Call `src/lib/db/repositories/*` |
| `src/app/api/account/invitations/[id]/route.ts` | Server → **Repository** | `account_invitations`:50 | Call `src/lib/db/repositories/*` |
| `src/app/api/account/invitations/route.ts` | Server → **Repository** | `account_invitations`:147, `account_invitations`:223 | Call `src/lib/db/repositories/*` |
| `src/app/api/account/members/route.ts` | Server → **Repository** | `profiles`:40 | Call `src/lib/db/repositories/*` |
| `src/app/api/account/route.ts` | Server → **Repository** | `accounts`:88 | Call `src/lib/db/repositories/*` |
| `src/app/api/ai/autoreply/[conversationId]/route.ts` | Server → **Repository** | `conversations`:52, `conversations`:90 | Call `src/lib/db/repositories/*` |
| `src/app/api/ai/config/route.ts` | Server → **Repository** | `ai_configs`:34, `profiles`:116, `ai_configs`:138, `ai_configs`:246, `ai_configs`:257, `ai_configs`:288 | Call `src/lib/db/repositories/*` |
| `src/app/api/ai/draft/route.ts` | Server → **Repository** | `conversations`:52 | Call `src/lib/db/repositories/*` |
| `src/app/api/ai/knowledge/[id]/route.ts` | Server → **Repository** | `ai_knowledge_documents`:25, `ai_knowledge_documents`:70, `ai_knowledge_documents`:136 | Call `src/lib/db/repositories/*` |
| `src/app/api/ai/knowledge/reindex/route.ts` | Server → **Repository** | `ai_knowledge_documents`:26 | Call `src/lib/db/repositories/*` |
| `src/app/api/ai/knowledge/route.ts` | Server → **Repository** | `ai_knowledge_documents`:24, `ai_knowledge_documents`:64 | Call `src/lib/db/repositories/*` |
| `src/app/api/ai/test/route.ts` | Server → **Repository** | `ai_configs`:53 | Call `src/lib/db/repositories/*` |
| `src/app/api/ai/usage/route.ts` | Server → **Repository** | `ai_usage_log`:59 | Call `src/lib/db/repositories/*` |
| `src/app/api/automations/[id]/duplicate/route.ts` | Server → **Repository** | `automations`:34, `automations`:43, `automation_steps`:64, `automation_steps`:88 | Call `src/lib/db/repositories/*` |
| `src/app/api/automations/[id]/route.ts` | Server → **Repository** | `automations`:52, `automations`:90, `automations`:139, `automations`:171 | Call `src/lib/db/repositories/*` |
| `src/app/api/automations/cron/route.ts` | Server → **Repository** | `automation_pending_executions`:46 | Call `src/lib/db/repositories/*` |
| `src/app/api/automations/route.ts` | Server → **Repository** | `automations`:23, `profiles`:50, `automations`:112 | Call `src/lib/db/repositories/*` |
| `src/app/api/flows/[id]/activate/route.ts` | Server → **Repository** | `flows`:62, `flows`:76, `flow_nodes`:82, `flows`:115, `flow_runs`:127 | Call `src/lib/db/repositories/*` |
| `src/app/api/flows/[id]/route.ts` | Server → **Repository** | `flows`:43, `flows`:63, `flow_nodes`:65, `flows`:168, `flows`:181, `flow_nodes`:187, `flows`:215, `flow_nodes`:226, `flows`:270 | Call `src/lib/db/repositories/*` |
| `src/app/api/flows/[id]/runs/route.ts` | Server → **Repository** | `flows`:39, `flow_runs`:51, `flow_run_events`:72 | Call `src/lib/db/repositories/*` |
| `src/app/api/flows/route.ts` | Server → **Repository** | `flows`:42, `profiles`:71, `flows`:114, `flow_nodes`:134, `flows`:146, `flows`:163 | Call `src/lib/db/repositories/*` |
| `src/app/api/quick-replies/[id]/route.ts` | Server → **Repository** | `quick_replies`:41, `quick_replies`:57, `quick_replies`:80 | Call `src/lib/db/repositories/*` |
| `src/app/api/quick-replies/route.ts` | Server → **Repository** | `quick_replies`:19, `quick_replies`:67 | Call `src/lib/db/repositories/*` |
| `src/app/api/v1/broadcasts/[id]/route.ts` | Server → **Repository** | `broadcasts`:25 | Call `src/lib/db/repositories/*` |
| `src/app/api/v1/contacts/[id]/route.ts` | Server → **Repository** | `contacts`:73 | Call `src/lib/db/repositories/*` |
| `src/app/api/v1/contacts/route.ts` | Server → **Repository** | `contacts`:53 | Call `src/lib/db/repositories/*` |
| `src/app/api/v1/conversations/[id]/messages/route.ts` | Server → **Repository** | `conversations`:30, `messages`:38 | Call `src/lib/db/repositories/*` |
| `src/app/api/v1/conversations/[id]/route.ts` | Server → **Repository** | `conversations`:26 | Call `src/lib/db/repositories/*` |
| `src/app/api/v1/conversations/route.ts` | Server → **Repository** | `conversations`:36 | Call `src/lib/db/repositories/*` |
| `src/app/api/v1/webhooks/[id]/route.ts` | Server → **Repository** | `webhook_endpoints`:30, `webhook_endpoints`:104, `webhook_endpoints`:133 | Call `src/lib/db/repositories/*` |
| `src/app/api/v1/webhooks/route.ts` | Server → **Repository** | `webhook_endpoints`:26, `webhook_endpoints`:79 | Call `src/lib/db/repositories/*` |
| `src/app/api/whatsapp/broadcast/route.ts` | Server → **Repository** | `whatsapp_config`:127 | Call `src/lib/db/repositories/*` |
| `src/app/api/whatsapp/config/route.ts` | Server → **Repository** | `whatsapp_config`:103, `whatsapp_config`:286, `whatsapp_config`:361, `whatsapp_config`:482, `whatsapp_config`:499, `whatsapp_config`:562 | Call `src/lib/db/repositories/*` |
| `src/app/api/whatsapp/config/verify-registration/route.ts` | Server → **Repository** | `whatsapp_config`:54 | Call `src/lib/db/repositories/*` |
| `src/app/api/whatsapp/health/route.ts` | Server → **Repository** | `whatsapp_config`:32 | Call `src/lib/db/repositories/*` |
| `src/app/api/whatsapp/media/[mediaId]/route.ts` | Server → **Repository** | `whatsapp_config`:44 | Call `src/lib/db/repositories/*` |
| `src/app/api/whatsapp/react/route.ts` | Server → **Repository** | `messages`:56, `conversations`:75, `whatsapp_config`:103 | Call `src/lib/db/repositories/*` |
| `src/app/api/whatsapp/send/route.ts` | Server → **Repository** | `conversations`:103, `contacts`:120, `conversations`:215, `conversations`:227 | Call `src/lib/db/repositories/*` |
| `src/app/api/whatsapp/templates/[id]/route.ts` | Server → **Repository** | `message_templates`:91, `whatsapp_config`:148, `message_templates`:183, `message_templates`:196, `message_templates`:250, `whatsapp_config`:261, `message_templates`:286 | Call `src/lib/db/repositories/*` |
| `src/app/api/whatsapp/templates/submit/route.ts` | Server → **Repository** | `message_templates`:71, `message_templates`:87, `message_templates`:96 | Call `src/lib/db/repositories/*` |
| `src/app/api/whatsapp/templates/sync/route.ts` | Server → **Repository** | `message_templates`:221, `message_templates`:242, `message_templates`:256 | Call `src/lib/db/repositories/*` |
| `src/app/api/whatsapp/webhook/route.ts` | Server → **Repository** | `whatsapp_config`:183, `whatsapp_config`:216, `whatsapp_config`:306, `whatsapp_config`:380, `messages`:537, `message_reactions`:580, `message_reactions`:592, `messages`:749, `contacts`:1256, `contacts`:1347, `contacts`:1378, `conversations`:1436, `conversations`:1455, `conversations`:1471 | Call `src/lib/db/repositories/*` |
| `src/components/automations/automation-builder.tsx` | Browser → **New/existing API route** | `tags`:288, `message_templates`:290, `custom_fields`:294, `pipelines`:295, `pipeline_stages`:297 | Fetch `/api/...` route backed by repository |
| `src/components/broadcasts/step1-choose-template.tsx` | Browser → **New/existing API route** | `message_templates`:37 | Fetch `/api/...` route backed by repository |
| `src/components/broadcasts/step2-select-audience.tsx` | Browser → **New/existing API route** | `tags`:107, `custom_fields`:124 | Fetch `/api/...` route backed by repository |
| `src/components/broadcasts/step3-personalize.tsx` | Browser → **New/existing API route** | `custom_fields`:83, `contacts`:85, `contact_custom_values`:101 | Fetch `/api/...` route backed by repository |
| `src/components/contacts/contact-detail-view.tsx` | Browser → **New/existing API route** | `contacts`:111, `tags`:130, `contact_tags`:131, `contact_notes`:145, `custom_fields`:159, `contact_custom_values`:161, `deals`:181, `contacts`:224, `contact_notes`:279, `contact_notes`:298, `contact_custom_values`:322, `contact_custom_values`:329 | Fetch `/api/...` route backed by repository |
| `src/components/contacts/contact-form.tsx` | Browser → **New/existing API route** | `tags`:111, `contacts`:167, `contacts`:179 | Fetch `/api/...` route backed by repository |
| `src/components/contacts/custom-fields-manager.tsx` | Browser → **New/existing API route** | `custom_fields`:72, `custom_fields`:110, `custom_fields`:141, `custom_fields`:163 | Fetch `/api/...` route backed by repository |
| `src/components/contacts/import-modal.tsx` | Browser → **New/existing API route** | `tags`:195, `contacts`:243, `contacts`:295, `contacts`:306 | Fetch `/api/...` route backed by repository |
| `src/components/inbox/contact-sidebar.tsx` | Browser → **New/existing API route** | `deals`:67, `contact_notes`:72, `contact_tags`:77, `tags`:80, `contact_notes`:147 | Fetch `/api/...` route backed by repository |
| `src/components/inbox/conversation-list.tsx` | Browser → **New/existing API route** | `conversations`:115, `tags`:151 | Fetch `/api/...` route backed by repository |
| `src/components/inbox/message-thread.tsx` | Browser → **New/existing API route** | `message_templates`:223, `profiles`:279, `messages`:366, `message_reactions`:447, `conversations`:555, `conversations`:758, `conversations`:947 | Fetch `/api/...` route backed by repository |
| `src/components/inbox/template-picker.tsx` | Browser → **New/existing API route** | `message_templates`:121 | Fetch `/api/...` route backed by repository |
| `src/components/pipelines/deal-form.tsx` | Browser → **New/existing API route** | `profiles`:125, `contacts`:139, `conversations`:171, `deals`:206, `deals`:230, `deals`:249, `deals`:267 | Fetch `/api/...` route backed by repository |
| `src/components/pipelines/pipeline-settings.tsx` | Browser → **New/existing API route** | `pipeline_stages`:125, `pipelines`:142, `pipeline_stages`:145, `pipeline_stages`:165, `deals`:187, `pipeline_stages`:195, `pipelines`:210 | Fetch `/api/...` route backed by repository |
| `src/components/settings/deals-settings.tsx` | Browser → **New/existing API route** | `accounts`:57 | Fetch `/api/...` route backed by repository |
| `src/components/settings/inbox-settings.tsx` | Browser → **New/existing API route** | `accounts`:34, `accounts`:59 | Fetch `/api/...` route backed by repository |
| `src/components/settings/profile-form.tsx` | Browser → **New/existing API route** | `avatars`:127, `profiles`:143 | Cloudinary authenticated upload API route + `profile.repo` |
| `src/components/settings/settings-overview.tsx` | Browser → **New/existing API route** | `message_templates`:73, `message_templates`:77, `tags`:82, `custom_fields`:85, `whatsapp_config`:124 | Fetch `/api/...` route backed by repository |
| `src/components/settings/tag-manager.tsx` | Browser → **New/existing API route** | `tags`:97, `tags`:129 | Fetch `/api/...` route backed by repository |
| `src/components/settings/whatsapp-config.tsx` | Browser → **New/existing API route** | `whatsapp_config`:153, `whatsapp_config`:255 | Fetch `/api/...` route backed by repository |
| `src/hooks/use-auth.tsx` | Browser → **New/existing API route** | `profiles`:193, `accounts`:239 | Fetch `/api/...` route backed by repository |
| `src/hooks/use-broadcast-sending.ts` | Browser → **New/existing API route** | `contact_custom_values`:160, `contacts`:241, `contacts`:275, `broadcasts`:327, `broadcast_recipients`:394, `broadcasts`:403, `broadcast_recipients`:426, `broadcast_recipients`:527, `broadcast_recipients`:538, `broadcast_recipients`:549, `broadcast_recipients`:565, `broadcasts`:590 | Fetch `/api/...` route backed by repository |
| `src/hooks/use-browser-notifications.ts` | Browser → **New/existing API route** | `conversations`:87 | Fetch `/api/...` route backed by repository |
| `src/hooks/use-presence.ts` | Browser → **New/existing API route** | `member_presence`:117 | Fetch `/api/...` route backed by repository |
| `src/hooks/use-total-unread.ts` | Browser → **New/existing API route** | `conversations`:32 | Fetch `/api/...` route backed by repository |
| `src/hooks/use-unread-notifications.ts` | Browser → **New/existing API route** | `notifications`:29 | Fetch `/api/...` route backed by repository |
| `src/lib/ai/auto-reply.ts` | Server → **Repository** | `automations`:76, `conversations`:85, `conversations`:172, `conversations`:179, `messages`:235 | Call `src/lib/db/repositories/*` |
| `src/lib/ai/config.ts` | Server → **Repository** | `ai_configs`:39, `ai_configs`:103 | Call `src/lib/db/repositories/*` |
| `src/lib/ai/context.ts` | Server → **Repository** | `messages`:25 | Call `src/lib/db/repositories/*` |
| `src/lib/ai/knowledge.ts` | Server → **Repository** | `ai_knowledge_chunks`:52, `ai_knowledge_chunks`:65, `ai_knowledge_chunks`:72, `ai_knowledge_chunks`:106 | Call `src/lib/db/repositories/*` |
| `src/lib/ai/usage.ts` | Server → **Repository** | `ai_usage_log`:35 | Call `src/lib/db/repositories/*` |
| `src/lib/api-keys/store.ts` | Server → **Repository** | `api_keys`:41, `accounts`:75, `api_keys`:92 | Call `src/lib/db/repositories/*` |
| `src/lib/api/v1/contacts.ts` | Server → **Repository** | `whatsapp_config`:83, `accounts`:91, `contacts`:137, `contacts`:198, `contact_tags`:228, `contact_tags`:245, `contacts`:275 | Call `src/lib/db/repositories/*` |
| `src/lib/api/v1/pagination.ts` | Server → **Repository** | `contacts`:107 | Call `src/lib/db/repositories/*` |
| `src/lib/auth/account.ts` | Server → **Repository** | `profiles`:121, `accounts`:154 | Call `src/lib/db/repositories/*` |
| `src/lib/auth/session-user.ts` | Server → **Repository** | `profiles`:44 | Call `src/lib/db/repositories/*` |
| `src/lib/automations/engine.ts` | Server → **Repository** | `contacts`:86, `conversations`:109, `automations`:128, `automations`:176, `automation_pending_executions`:246, `automation_pending_executions`:264, `automations`:274, `automation_pending_executions`:332, `automation_steps`:368, `automation_pending_executions`:394, `automation_pending_executions`:405, `automation_logs`:425, `automation_steps`:500, `automation_steps`:655, `automation_pending_executions`:694, `automation_pending_executions`:709, `automation_pending_executions`:743, `automation_pending_executions`:749, `contact_tags`:885, `profiles`:901, `conversations`:909, `custom_fields`:933, `contact_custom_values`:945, `contacts`:961, `accounts`:977, `deals`:981, `conversations`:1027, `conversations`:1058, `conversations`:1069, `contact_tags`:1170, `contacts`:1181, `automation_logs`:1225, `automation_logs`:1239, `automation_logs`:1249, `automation_logs`:1260, `automation_logs`:1267, `automation_pending_executions`:1274 | Call `src/lib/db/repositories/*` |
| `src/lib/automations/meta-send.ts` | Server → **Repository** | `whatsapp_config`:121 | Call `src/lib/db/repositories/*` |
| `src/lib/automations/steps-tree.ts` | Server → **Repository** | `automation_steps`:44, `automation_steps`:55, `automation_steps`:60, `automation_steps`:69, `automation_steps`:85, `automation_steps`:165 | Call `src/lib/db/repositories/*` |
| `src/lib/broadcast-audience.ts` | Server → **Repository** | `contact_tags`:53, `contact_custom_values`:71, `contacts`:89, `contacts`:100, `contacts`:116, `contacts`:225 | Call `src/lib/db/repositories/*` |
| `src/lib/contacts/dedupe.ts` | Server → **Repository** | `contacts`:46 | Call `src/lib/db/repositories/*` |
| `src/lib/contacts/referral-source.ts` | Server → **Repository** | `contacts`:96 | Call `src/lib/db/repositories/*` |
| `src/lib/contacts/resolve-import-tags.ts` | Server → **Repository** | `tags`:32, `contact_tags`:68, `contact_tags`:79, `tags`:99, `tags`:170, `contact_tags`:242 | Call `src/lib/db/repositories/*` |
| `src/lib/contacts/tag-write.ts` | Server → **Repository** | `contacts`:36, `tags`:42, `contact_tags`:72, `contact_tags`:93 | Call `src/lib/db/repositories/*` |
| `src/lib/conversations/first-inbound.ts` | Server → **Repository** | `conversations`:11 | Call `src/lib/db/repositories/*` |
| `src/lib/conversations/reopen.ts` | Server → **Repository** | `conversations`:28 | Call `src/lib/db/repositories/*` |
| `src/lib/dashboard/queries.ts` | Server → **Repository** | `messages`:13, `contacts`:19, `deals`:24, `broadcasts`:29, `automation_logs`:34 | Call `src/lib/db/repositories/*` |
| `src/lib/flows/engine.ts` | Server → **Repository** | `flow_runs`:238, `flows`:258, `flow_nodes`:276, `flow_run_events`:303, `flow_runs`:335, `flow_run_events`:343, `flows`:371, `messages`:438, `flow_runs`:443, `messages`:482, `flow_runs`:487, `conversations`:508, `contact_tags`:542, `contacts`:558, `flow_runs`:610, `messages`:731, `flow_runs`:736, `flow_runs`:912, `flow_runs`:942, `conversations`:1202, `flow_runs`:1223, `flow_runs`:1265 | Call `src/lib/db/repositories/*` |
| `src/lib/flows/meta-send.ts` | Server → **Repository** | `whatsapp_config`:37 | Call `src/lib/db/repositories/*` |
| `src/lib/flows/timeout.ts` | Server → **Repository** | `flow_runs`:33, `flow_run_events`:45 | Call `src/lib/db/repositories/*` |
| `src/lib/health/report.ts` | Server → **Repository** | `accounts`:20 | Call `src/lib/db/repositories/*` |
| `src/lib/inbox/business-reaction.ts` | Server → **Repository** | `message_reactions`:73, `message_reactions`:90, `message_reactions`:97 | Call `src/lib/db/repositories/*` |
| `src/lib/inbox/message-history.ts` | Server → **Repository** | `messages`:12 | Call `src/lib/db/repositories/*` |
| `src/lib/inbox/new-conversation.ts` | Server → **Repository** | `contacts`:20, `conversations`:38 | Call `src/lib/db/repositories/*` |
| `src/lib/settings/account-catalog.ts` | Server → **Repository** | `message_templates`:11, `tags`:26 | Call `src/lib/db/repositories/*` |
| `src/lib/storage/media-access.ts` | Server → **Repository** | `profiles`:26 | Call `src/lib/db/repositories/*` |
| `src/lib/storage/upload-media.ts` | Server → **Repository** | `profiles`:115 | Call `src/lib/db/repositories/*` |
| `src/lib/webhooks/deliver.ts` | Server → **Repository** | `webhook_endpoints`:55, `webhook_endpoints`:134 | Call `src/lib/db/repositories/*` |
| `src/lib/whatsapp/app-binding.ts` | Server → **Repository** | `whatsapp_config`:42 | Call `src/lib/db/repositories/*` |
| `src/lib/whatsapp/broadcast-core.ts` | Server → **Repository** | `whatsapp_config`:118, `broadcast_recipients`:302, `broadcast_recipients`:312, `broadcast_recipients`:343, `broadcast_recipients`:356, `broadcasts`:361 | Call `src/lib/db/repositories/*` |
| `src/lib/whatsapp/broadcast-recipient-webhook.ts` | Server → **Repository** | `broadcast_recipients`:45, `broadcast_recipients`:57, `broadcast_recipients`:98, `broadcast_recipients`:113 | Call `src/lib/db/repositories/*` |
| `src/lib/whatsapp/broadcast-resume.ts` | Server → **Repository** | `broadcasts`:74, `broadcasts`:96, `broadcasts`:146, `broadcast_recipients`:173, `broadcast_recipients`:206, `whatsapp_config`:229, `broadcasts`:286 | Call `src/lib/db/repositories/*` |
| `src/lib/whatsapp/conversation-scope.ts` | Server → **Repository** | `conversations`:39 | Call `src/lib/db/repositories/*` |
| `src/lib/whatsapp/engine-send.ts` | Server → **Repository** | `contacts`:38, `contacts`:91, `messages`:111, `conversations`:122 | Call `src/lib/db/repositories/*` |
| `src/lib/whatsapp/message-status-sync.ts` | Server → **Repository** | `messages`:46, `messages`:77, `pending_message_statuses`:95, `pending_message_statuses`:113, `pending_message_statuses`:129, `pending_message_statuses`:164 | Call `src/lib/db/repositories/*` |
| `src/lib/whatsapp/registration-from-inbound.ts` | Server → **Repository** | `whatsapp_config`:10 | Call `src/lib/db/repositories/*` |
| `src/lib/whatsapp/resolve-conversation.ts` | Server → **Repository** | `whatsapp_config`:63, `contacts`:100, `conversations`:171, `conversations`:188, `conversations`:200 | Call `src/lib/db/repositories/*` |
| `src/lib/whatsapp/send-message.ts` | Server → **Repository** | `conversations`:229, `whatsapp_config`:263, `whatsapp_config`:281, `messages`:300, `contacts`:456, `messages`:484, `conversations`:522, `flow_runs`:535 | Call `src/lib/db/repositories/*` |
| `src/lib/whatsapp/template-body.ts` | Server → **Repository** | `message_templates`:101 | Call `src/lib/db/repositories/*` |
| `src/lib/whatsapp/template-route-helpers.ts` | Server → **Repository** | `whatsapp_config`:83 | Call `src/lib/db/repositories/*` |
| `src/lib/whatsapp/template-webhook.ts` | Server → **Repository** | `whatsapp_config`:155, `message_templates`:184, `message_templates`:341 | Call `src/lib/db/repositories/*` |
