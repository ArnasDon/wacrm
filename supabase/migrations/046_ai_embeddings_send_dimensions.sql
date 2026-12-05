-- ============================================================
-- 046_ai_embeddings_send_dimensions.sql — Optional explicit
--                                         `dimensions: 1536` flag
--
-- Allows accounts using Matryoshka / tunable embedding models
-- (e.g. nvidia/llama-3.2-nv-embedqa-1b-v2, text-embedding-3-large)
-- to explicitly request 1536-dim vectors from the provider without
-- sending an unsupported `dimensions` parameter to fixed-size models.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS embeddings_send_dimensions boolean NOT NULL DEFAULT false;
