-- ============================================================
-- 044_ai_openai_compatible.sql — Support any OpenAI-compatible provider
--
-- Extends the BYO AI provider enum from ('openai', 'anthropic') to
-- include 'openai_compatible' (e.g. NVIDIA NIM, Groq, OpenRouter,
-- Together, vLLM, Ollama) and stores the custom endpoint `base_url`
-- on `ai_configs`.
--
-- Also widens `ai_usage_log.provider`'s CHECK constraint so token
-- usage logging continues to work for 'openai_compatible' calls.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS base_url text;

ALTER TABLE ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_provider_check;

ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_provider_check
  CHECK (provider IN ('openai', 'anthropic', 'openai_compatible'));

ALTER TABLE ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_base_url_required;

ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_base_url_required
  CHECK (
    provider <> 'openai_compatible'
    OR (base_url IS NOT NULL AND length(btrim(base_url)) > 0)
  );

ALTER TABLE ai_usage_log
  DROP CONSTRAINT IF EXISTS ai_usage_log_provider_check;

ALTER TABLE ai_usage_log
  ADD CONSTRAINT ai_usage_log_provider_check
  CHECK (provider IN ('openai', 'anthropic', 'openai_compatible'));
