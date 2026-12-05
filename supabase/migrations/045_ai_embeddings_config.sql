-- ============================================================
-- 045_ai_embeddings_config.sql — Provider-agnostic embeddings &
--                                model-aware KB reindexing
--
-- Extends `ai_configs` with independent embedding provider/model/
-- base_url/dimensions settings (defaulting existing installations
-- to OpenAI + text-embedding-3-small @ 1536 dims), tracks the active
-- index provider/model per account and per chunk, and adds tracked
-- staged reindex jobs so model switches migrate atomically without
-- mixing vector spaces or disrupting keyword/existing semantic search.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- 1. Independent embedding configuration + active index metadata on ai_configs
ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS embeddings_provider text NOT NULL DEFAULT 'openai',
  ADD COLUMN IF NOT EXISTS embeddings_model text NOT NULL DEFAULT 'text-embedding-3-small',
  ADD COLUMN IF NOT EXISTS embeddings_base_url text,
  ADD COLUMN IF NOT EXISTS embeddings_dimensions integer NOT NULL DEFAULT 1536,
  ADD COLUMN IF NOT EXISTS embeddings_index_provider text,
  ADD COLUMN IF NOT EXISTS embeddings_index_model text,
  ADD COLUMN IF NOT EXISTS embeddings_index_base_url text,
  ADD COLUMN IF NOT EXISTS embeddings_indexed_at timestamptz;

ALTER TABLE ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_embeddings_provider_check;

ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_embeddings_provider_check
  CHECK (embeddings_provider IN ('openai', 'nvidia', 'openai_compatible'));

ALTER TABLE ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_embeddings_dimensions_check;

ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_embeddings_dimensions_check
  CHECK (embeddings_dimensions = 1536);

ALTER TABLE ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_embeddings_base_url_required;

ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_embeddings_base_url_required
  CHECK (
    embeddings_provider <> 'openai_compatible'
    OR (embeddings_base_url IS NOT NULL AND length(btrim(embeddings_base_url)) > 0)
  );

-- 2. Track which provider/model produced each chunk's vector
ALTER TABLE ai_knowledge_chunks
  ADD COLUMN IF NOT EXISTS embedding_provider text,
  ADD COLUMN IF NOT EXISTS embedding_model text;

CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_embedding_space_idx
  ON ai_knowledge_chunks (account_id, embedding_provider, embedding_model)
  WHERE embedding IS NOT NULL;

-- Backfill existing OpenAI vectors non-destructively
UPDATE ai_knowledge_chunks
SET embedding_provider = 'openai',
    embedding_model = 'text-embedding-3-small'
WHERE embedding IS NOT NULL
  AND (embedding_provider IS NULL OR embedding_model IS NULL);

UPDATE ai_configs c
SET embeddings_index_provider = 'openai',
    embeddings_index_model = 'text-embedding-3-small',
    embeddings_indexed_at = COALESCE(c.embeddings_indexed_at, now())
WHERE c.embeddings_index_model IS NULL
  AND EXISTS (
    SELECT 1
    FROM ai_knowledge_chunks k
    WHERE k.account_id = c.account_id
      AND k.embedding IS NOT NULL
  );

-- 3. Tracked reindex jobs
CREATE TABLE IF NOT EXISTS ai_knowledge_reindex_jobs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id          uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  status              text NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  provider            text NOT NULL CHECK (provider IN ('openai', 'nvidia', 'openai_compatible')),
  model               text NOT NULL,
  base_url            text,
  dimensions          integer NOT NULL DEFAULT 1536 CHECK (dimensions = 1536),
  total_documents     integer NOT NULL DEFAULT 0,
  processed_documents integer NOT NULL DEFAULT 0,
  total_chunks        integer NOT NULL DEFAULT 0,
  processed_chunks    integer NOT NULL DEFAULT 0,
  error_message       text,
  started_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  completed_at        timestamptz
);

CREATE INDEX IF NOT EXISTS ai_knowledge_reindex_jobs_account_idx
  ON ai_knowledge_reindex_jobs (account_id, started_at DESC);

-- Prevent conflicting concurrent reindex jobs per account at the DB level
CREATE UNIQUE INDEX IF NOT EXISTS ai_knowledge_reindex_jobs_running_uidx
  ON ai_knowledge_reindex_jobs (account_id)
  WHERE status = 'running';

ALTER TABLE ai_knowledge_reindex_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_knowledge_reindex_jobs_select ON ai_knowledge_reindex_jobs;
CREATE POLICY ai_knowledge_reindex_jobs_select ON ai_knowledge_reindex_jobs FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS ai_knowledge_reindex_jobs_insert ON ai_knowledge_reindex_jobs;
CREATE POLICY ai_knowledge_reindex_jobs_insert ON ai_knowledge_reindex_jobs FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_knowledge_reindex_jobs_update ON ai_knowledge_reindex_jobs;
CREATE POLICY ai_knowledge_reindex_jobs_update ON ai_knowledge_reindex_jobs FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_knowledge_reindex_jobs_delete ON ai_knowledge_reindex_jobs;
CREATE POLICY ai_knowledge_reindex_jobs_delete ON ai_knowledge_reindex_jobs FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- 4. Staging table for atomic index replacement (partial vectors stay isolated)
CREATE TABLE IF NOT EXISTS ai_knowledge_chunk_staging (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id             uuid NOT NULL REFERENCES ai_knowledge_reindex_jobs(id) ON DELETE CASCADE,
  account_id         uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  document_id        uuid NOT NULL REFERENCES ai_knowledge_documents(id) ON DELETE CASCADE,
  chunk_index        integer NOT NULL DEFAULT 0,
  content            text NOT NULL,
  embedding          vector(1536) NOT NULL,
  embedding_provider text NOT NULL,
  embedding_model    text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_knowledge_chunk_staging_job_idx
  ON ai_knowledge_chunk_staging (job_id, account_id);

ALTER TABLE ai_knowledge_chunk_staging ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_knowledge_chunk_staging_admin ON ai_knowledge_chunk_staging;
CREATE POLICY ai_knowledge_chunk_staging_admin ON ai_knowledge_chunk_staging FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- 5. Model-aware semantic retrieval RPC (keeps SECURITY INVOKER from 032)
DROP FUNCTION IF EXISTS public.match_ai_knowledge_semantic(uuid, text, integer);
DROP FUNCTION IF EXISTS public.match_ai_knowledge_semantic(uuid, text, integer, text, text);

CREATE OR REPLACE FUNCTION public.match_ai_knowledge_semantic(
  p_account_id      uuid,
  p_query_embedding text,
  p_match_count     integer,
  p_provider        text DEFAULT NULL,
  p_model           text DEFAULT NULL
)
RETURNS TABLE (id uuid, content text, distance real) AS $$
  SELECT c.id,
         c.content,
         (c.embedding <=> p_query_embedding::vector(1536)) AS distance
  FROM ai_knowledge_chunks c
  WHERE c.account_id = p_account_id
    AND c.embedding IS NOT NULL
    AND (p_provider IS NULL OR c.embedding_provider = p_provider)
    AND (p_model IS NULL OR c.embedding_model = p_model)
  ORDER BY c.embedding <=> p_query_embedding::vector(1536)
  LIMIT GREATEST(p_match_count, 0);
$$ LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public;

REVOKE ALL ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer, text, text) TO authenticated, service_role;

-- 6. Atomic commit RPC for staged reindex replacement
CREATE OR REPLACE FUNCTION public.commit_ai_knowledge_reindex(
  p_account_id uuid,
  p_job_id     uuid
)
RETURNS void AS $$
DECLARE
  v_job ai_knowledge_reindex_jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_job
  FROM ai_knowledge_reindex_jobs
  WHERE id = p_job_id
    AND account_id = p_account_id
    AND status = 'running'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active reindex job % not found for account %', p_job_id, p_account_id;
  END IF;

  DELETE FROM ai_knowledge_chunks
  WHERE account_id = p_account_id;

  INSERT INTO ai_knowledge_chunks (
    document_id,
    account_id,
    chunk_index,
    content,
    embedding,
    embedding_provider,
    embedding_model
  )
  SELECT
    s.document_id,
    s.account_id,
    s.chunk_index,
    s.content,
    s.embedding,
    s.embedding_provider,
    s.embedding_model
  FROM ai_knowledge_chunk_staging s
  INNER JOIN ai_knowledge_documents d
    ON d.id = s.document_id
   AND d.account_id = p_account_id
  WHERE s.job_id = p_job_id
    AND s.account_id = p_account_id
  ORDER BY s.document_id, s.chunk_index;

  UPDATE ai_configs
  SET embeddings_index_provider = v_job.provider,
      embeddings_index_model = v_job.model,
      embeddings_index_base_url = v_job.base_url,
      embeddings_indexed_at = now()
  WHERE account_id = p_account_id;

  DELETE FROM ai_knowledge_chunk_staging
  WHERE job_id = p_job_id
    AND account_id = p_account_id;

  UPDATE ai_knowledge_reindex_jobs
  SET status = 'completed',
      completed_at = now(),
      updated_at = now()
  WHERE id = p_job_id
    AND account_id = p_account_id;
END;
$$ LANGUAGE plpgsql SECURITY INVOKER SET search_path = public;

REVOKE ALL ON FUNCTION public.commit_ai_knowledge_reindex(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.commit_ai_knowledge_reindex(uuid, uuid) TO authenticated, service_role;
