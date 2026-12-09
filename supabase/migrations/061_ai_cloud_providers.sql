ALTER TABLE ai_configs DROP CONSTRAINT IF EXISTS ai_configs_provider_check;
ALTER TABLE ai_configs ADD CONSTRAINT ai_configs_provider_check
  CHECK (provider IN ('openai', 'anthropic', 'openai_compatible', 'openrouter', 'amazon_bedrock', 'azure_ai'));

ALTER TABLE ai_configs DROP CONSTRAINT IF EXISTS ai_configs_openai_compatible_base_url_check;
ALTER TABLE ai_configs DROP CONSTRAINT IF EXISTS ai_configs_endpoint_check;
ALTER TABLE ai_configs ADD CONSTRAINT ai_configs_endpoint_check
  CHECK (provider NOT IN ('openai_compatible', 'amazon_bedrock', 'azure_ai') OR (base_url IS NOT NULL AND btrim(base_url) <> ''));

ALTER TABLE ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_provider_check;
ALTER TABLE ai_usage_log ADD CONSTRAINT ai_usage_log_provider_check
  CHECK (provider IN ('openai', 'anthropic', 'openai_compatible', 'openrouter', 'amazon_bedrock', 'azure_ai'));
