import type { SupabaseClient } from '@supabase/supabase-js'
import { chunkText } from './chunk'
import { MAX_EMBEDDING_BATCH_SIZE } from './defaults'
import { embedTexts, sanitizeEmbeddingError, toVectorLiteral } from './embeddings'
import { AiError, type EmbeddingConfig } from './types'
import { NVIDIA_NIM_BASE_URL, normalizeOpenAiBaseUrl } from './base-url'
import { isMissingSchemaError } from './config'

// ============================================================
// Tracked, staged, model-aware knowledge-base reindex runner.
//
// Generates replacement vectors into `ai_knowledge_chunk_staging` in
// validated batches and swaps them into `ai_knowledge_chunks` inside a
// single atomic Postgres RPC (`commit_ai_knowledge_reindex`) only after
// every document succeeds. Failed jobs clean up staging rows and leave
// the existing searchable index untouched.
// ============================================================

export const REINDEX_STALE_MS = 15 * 60 * 1000

export interface ReindexJobRecord {
  id: string
  account_id: string
  status: 'running' | 'completed' | 'failed'
  provider: string
  model: string
  base_url: string | null
  dimensions: number
  total_documents: number
  processed_documents: number
  total_chunks: number
  processed_chunks: number
  error_message: string | null
  started_at: string
  updated_at: string
  completed_at: string | null
}

export interface StagedDocChunks {
  id: string
  chunks: string[]
}

function normalizeJobBaseUrl(config: EmbeddingConfig): string | null {
  if (config.provider === 'openai') return null
  const trimmed = config.baseUrl?.trim() ?? ''
  if (trimmed) return normalizeOpenAiBaseUrl(trimmed)
  return config.provider === 'nvidia' ? NVIDIA_NIM_BASE_URL : null
}

function isJobStale(job: ReindexJobRecord): boolean {
  if (job.status !== 'running') return false
  const updatedMs = Date.parse(job.updated_at || job.started_at)
  if (!Number.isFinite(updatedMs)) return false
  return Date.now() - updatedMs > REINDEX_STALE_MS
}

/**
 * Fetch the latest reindex job for an account, automatically expiring a
 * crashed/stale `running` job so the account does not deadlock.
 */
export async function getLatestReindexJob(
  db: SupabaseClient,
  accountId: string,
): Promise<ReindexJobRecord | null> {
  const { data, error } = await db
    .from('ai_knowledge_reindex_jobs')
    .select(
      'id, account_id, status, provider, model, base_url, dimensions, total_documents, processed_documents, total_chunks, processed_chunks, error_message, started_at, updated_at, completed_at',
    )
    .eq('account_id', accountId)
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    if (isMissingSchemaError(error)) return null
    throw error
  }
  if (!data) return null

  const job = data as ReindexJobRecord
  if (isJobStale(job)) {
    const nowIso = new Date().toISOString()
    await db
      .from('ai_knowledge_chunk_staging')
      .delete()
      .eq('job_id', job.id)
      .eq('account_id', accountId)
    const { data: expired } = await db
      .from('ai_knowledge_reindex_jobs')
      .update({
        status: 'failed',
        error_message: 'Reindex job timed out before completion.',
        updated_at: nowIso,
        completed_at: nowIso,
      })
      .eq('id', job.id)
      .eq('account_id', accountId)
      .eq('status', 'running')
      .select(
        'id, account_id, status, provider, model, base_url, dimensions, total_documents, processed_documents, total_chunks, processed_chunks, error_message, started_at, updated_at, completed_at',
      )
      .maybeSingle()
    return (expired as ReindexJobRecord | null) ?? { ...job, status: 'failed' }
  }

  return job
}

/**
 * Create a new `running` reindex job if none is currently active.
 * Pre-chunks documents so progress denominators are accurate upfront.
 */
export async function startReindexJob(
  db: SupabaseClient,
  args: {
    accountId: string
    userId: string | null
    embeddingConfig: EmbeddingConfig
  },
): Promise<{ job: ReindexJobRecord; docsWithChunks: StagedDocChunks[] }> {
  const { accountId, userId, embeddingConfig } = args

  const latest = await getLatestReindexJob(db, accountId)
  if (latest?.status === 'running') {
    throw new AiError('A reindex job is already running.', {
      code: 'reindex_in_progress',
      status: 409,
    })
  }

  const { data: docs, error: docsErr } = await db
    .from('ai_knowledge_documents')
    .select('id, content')
    .eq('account_id', accountId)
    .order('created_at', { ascending: true })

  if (docsErr) throw docsErr

  const docsWithChunks: StagedDocChunks[] = (docs ?? []).map(
    (doc: { id: string; content: string }) => ({
      id: doc.id,
      chunks: chunkText(doc.content),
    }),
  )
  const totalDocuments = docsWithChunks.length
  const totalChunks = docsWithChunks.reduce(
    (sum, d) => sum + d.chunks.length,
    0,
  )

  const { data: created, error: createErr } = await db
    .from('ai_knowledge_reindex_jobs')
    .insert({
      account_id: accountId,
      created_by: userId,
      status: 'running',
      provider: embeddingConfig.provider,
      model: embeddingConfig.model.trim(),
      base_url: normalizeJobBaseUrl(embeddingConfig),
      dimensions: embeddingConfig.dimensions,
      total_documents: totalDocuments,
      processed_documents: 0,
      total_chunks: totalChunks,
      processed_chunks: 0,
    })
    .select(
      'id, account_id, status, provider, model, base_url, dimensions, total_documents, processed_documents, total_chunks, processed_chunks, error_message, started_at, updated_at, completed_at',
    )
    .single()

  if (createErr) {
    if (isMissingSchemaError(createErr)) {
      throw new AiError(
        'Database migration 045_ai_embeddings_config.sql must be applied before running reindex jobs.',
        { code: 'migration_required', status: 400 },
      )
    }
    // 23505 unique_violation on ai_knowledge_reindex_jobs_running_uidx
    if ((createErr as { code?: string }).code === '23505') {
      throw new AiError('A reindex job is already running.', {
        code: 'reindex_in_progress',
        status: 409,
      })
    }
    throw createErr
  }

  return { job: created as ReindexJobRecord, docsWithChunks }
}

/**
 * Execute a started reindex job: embed chunks in validated batches into
 * staging, report progress, and atomically commit on full completion.
 * On any error, cleans up staging rows and marks the job failed without
 * modifying the active `ai_knowledge_chunks` table.
 */
export async function executeReindexJob(
  db: SupabaseClient,
  args: {
    jobId: string
    accountId: string
    embeddingConfig: EmbeddingConfig
    docsWithChunks: StagedDocChunks[]
  },
): Promise<ReindexJobRecord> {
  const { jobId, accountId, embeddingConfig, docsWithChunks } = args

  try {
    let processedDocuments = 0
    let processedChunks = 0

    for (const doc of docsWithChunks) {
      if (doc.chunks.length > 0) {
        for (
          let start = 0;
          start < doc.chunks.length;
          start += MAX_EMBEDDING_BATCH_SIZE
        ) {
          const batch = doc.chunks.slice(start, start + MAX_EMBEDDING_BATCH_SIZE)
          const vectors = await embedTexts(embeddingConfig, batch, {
            inputType: 'passage',
          })

          const stagingRows = batch.map((content, idx) => ({
            job_id: jobId,
            account_id: accountId,
            document_id: doc.id,
            chunk_index: start + idx,
            content,
            embedding: toVectorLiteral(vectors[idx]),
            embedding_provider: embeddingConfig.provider,
            embedding_model: embeddingConfig.model.trim(),
          }))

          const { error: stageErr } = await db
            .from('ai_knowledge_chunk_staging')
            .insert(stagingRows)
          if (stageErr) throw stageErr

          processedChunks += batch.length
        }
      }

      processedDocuments += 1
      await db
        .from('ai_knowledge_reindex_jobs')
        .update({
          processed_documents: processedDocuments,
          processed_chunks: processedChunks,
          updated_at: new Date().toISOString(),
        })
        .eq('id', jobId)
        .eq('account_id', accountId)
    }

    const { error: commitErr } = await db.rpc('commit_ai_knowledge_reindex', {
      p_account_id: accountId,
      p_job_id: jobId,
    })
    if (commitErr) throw commitErr

    const { data: completed } = await db
      .from('ai_knowledge_reindex_jobs')
      .select(
        'id, account_id, status, provider, model, base_url, dimensions, total_documents, processed_documents, total_chunks, processed_chunks, error_message, started_at, updated_at, completed_at',
      )
      .eq('id', jobId)
      .eq('account_id', accountId)
      .single()

    return completed as ReindexJobRecord
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err)
    const errorMessage = sanitizeEmbeddingError(rawMsg, embeddingConfig.apiKey)
    const nowIso = new Date().toISOString()

    try {
      await db
        .from('ai_knowledge_chunk_staging')
        .delete()
        .eq('job_id', jobId)
        .eq('account_id', accountId)
    } catch {
      // Best-effort staging cleanup.
    }

    const { data: failed } = await db
      .from('ai_knowledge_reindex_jobs')
      .update({
        status: 'failed',
        error_message: errorMessage,
        updated_at: nowIso,
        completed_at: nowIso,
      })
      .eq('id', jobId)
      .eq('account_id', accountId)
      .select(
        'id, account_id, status, provider, model, base_url, dimensions, total_documents, processed_documents, total_chunks, processed_chunks, error_message, started_at, updated_at, completed_at',
      )
      .maybeSingle()

    if (failed) return failed as ReindexJobRecord
    throw err
  }
}
