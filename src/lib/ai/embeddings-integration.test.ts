import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/webhooks/ssrf', () => ({
  isDeliverableUrl: vi.fn(async () => true),
}))

import { ingestDocument, retrieveKnowledge } from './knowledge'
import { executeReindexJob, startReindexJob, type ReindexJobRecord } from './reindex'
import { EMBEDDING_DIMENSIONS, type EmbeddingConfig, type EmbeddingIndexState } from './types'

function unitVec(seed: number): number[] {
  const arr = Array(EMBEDDING_DIMENSIONS).fill(0)
  arr[0] = seed
  arr[1] = 1 - seed * 0.1
  return arr
}

/**
 * In-memory Supabase mock simulating documents, chunks, staging, jobs,
 * index metadata on ai_configs, and both retrieval RPCs for end-to-end
 * configuration → ingestion → retrieval → migration → reindex testing.
 */
function makeIntegrationDb() {
  const docs: { id: string; account_id: string; content: string }[] = [
    {
      id: 'doc-1',
      account_id: 'acct-1',
      content: 'Free express shipping on orders over 50 dollars.',
    },
  ]
  let chunks: {
    id: string
    document_id: string
    account_id: string
    chunk_index: number
    content: string
    embedding: string | null
    embedding_provider: string | null
    embedding_model: string | null
  }[] = []
  let staging: {
    job_id: string
    document_id: string
    account_id: string
    chunk_index: number
    content: string
    embedding: string
    embedding_provider: string
    embedding_model: string
  }[] = []
  const jobs: ReindexJobRecord[] = []
  const indexState: EmbeddingIndexState = {
    provider: null,
    model: null,
    baseUrl: null,
    indexedAt: null,
  }

  const db = {
    from: (table: string) => {
      if (table === 'ai_knowledge_documents') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => Promise.resolve({ data: docs, error: null }),
        }
        return chain
      }
      if (table === 'ai_configs') {
        return {
          update: (payload: Record<string, unknown>) => {
            if ('embeddings_index_provider' in payload) {
              indexState.provider = payload.embeddings_index_provider as EmbeddingIndexState['provider']
              indexState.model = payload.embeddings_index_model as string | null
              indexState.baseUrl = payload.embeddings_index_base_url as string | null
              indexState.indexedAt = payload.embeddings_indexed_at as string | null
            }
            return { eq: () => Promise.resolve({ error: null }) }
          },
        }
      }
      if (table === 'ai_knowledge_chunks') {
        return {
          select: () => {
            const chain = {
              eq: () => chain,
              then: (resolve: (v: { count: number; error: null }) => unknown) =>
                resolve({ count: chunks.length, error: null }),
            }
            return chain
          },
          delete: () => ({
            eq: (_col: string, docId: string) => {
              chunks = chunks.filter((c) => c.document_id !== docId)
              return Promise.resolve({ error: null })
            },
          }),
          insert: (rows: typeof chunks) => {
            rows.forEach((r, idx) =>
              chunks.push({ ...r, id: `chunk-${chunks.length + idx + 1}` }),
            )
            return Promise.resolve({ error: null })
          },
        }
      }
      if (table === 'ai_knowledge_chunk_staging') {
        return {
          insert: (rows: typeof staging) => {
            staging.push(...rows)
            return Promise.resolve({ error: null })
          },
          delete: () => ({
            eq: (_col: string, jobId: string) => ({
              eq: () => {
                staging = staging.filter((s) => s.job_id !== jobId)
                return Promise.resolve({ error: null })
              },
            }),
          }),
        }
      }
      if (table === 'ai_knowledge_reindex_jobs') {
        return {
          select: () => {
            const filters: Record<string, string> = {}
            const chain = {
              eq: (col: string, val: string) => {
                filters[col] = val
                return chain
              },
              order: () => chain,
              limit: () => chain,
              maybeSingle: () =>
                Promise.resolve({
                  data: jobs.find((j) => !filters.id || j.id === filters.id) ?? null,
                  error: null,
                }),
              single: () =>
                Promise.resolve({
                  data: jobs.find((j) => !filters.id || j.id === filters.id) ?? null,
                  error: null,
                }),
            }
            return chain
          },
          insert: (payload: Record<string, unknown>) => ({
            select: () => ({
              single: () => {
                const row: ReindexJobRecord = {
                  id: `job-${jobs.length + 1}`,
                  account_id: payload.account_id as string,
                  status: 'running',
                  provider: payload.provider as string,
                  model: payload.model as string,
                  base_url: (payload.base_url as string | null) ?? null,
                  dimensions: 1536,
                  total_documents: payload.total_documents as number,
                  processed_documents: 0,
                  total_chunks: payload.total_chunks as number,
                  processed_chunks: 0,
                  error_message: null,
                  started_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                  completed_at: null,
                }
                jobs.unshift(row)
                return Promise.resolve({ data: row, error: null })
              },
            }),
          }),
          update: (payload: Record<string, unknown>) => {
            const filters: Record<string, string> = {}
            const chain = {
              eq: (col: string, val: string) => {
                filters[col] = val
                return chain
              },
              select: () => chain,
              maybeSingle: () => {
                const idx = jobs.findIndex((j) => j.id === filters.id)
                if (idx >= 0) jobs[idx] = { ...jobs[idx], ...payload }
                return Promise.resolve({
                  data: idx >= 0 ? jobs[idx] : null,
                  error: null,
                })
              },
              then: (resolve: (v: { error: null }) => unknown) => {
                const idx = jobs.findIndex((j) => j.id === filters.id)
                if (idx >= 0) jobs[idx] = { ...jobs[idx], ...payload }
                return resolve({ error: null })
              },
            }
            return chain
          },
        }
      }
      throw new Error(`Unexpected table: ${table}`)
    },
    rpc: (name: string, args: Record<string, unknown>) => {
      if (name === 'match_ai_knowledge_semantic') {
        const matched = chunks
          .filter(
            (c) =>
              c.embedding !== null &&
              c.embedding_provider === args.p_provider &&
              c.embedding_model === args.p_model,
          )
          .map((c) => ({ id: c.id, content: c.content }))
        return Promise.resolve({ data: matched, error: null })
      }
      if (name === 'match_ai_knowledge_fts') {
        const q = String(args.p_query ?? '').toLowerCase()
        const matched = chunks
          .filter((c) =>
            q.split(/\s+/).some((w) => w && c.content.toLowerCase().includes(w)),
          )
          .map((c) => ({ id: c.id, content: c.content }))
        return Promise.resolve({ data: matched, error: null })
      }
      if (name === 'commit_ai_knowledge_reindex') {
        const jobId = args.p_job_id as string
        const job = jobs.find((j) => j.id === jobId)!
        chunks = staging
          .filter((s) => s.job_id === jobId)
          .map((s, idx) => ({
            id: `reindexed-chunk-${idx + 1}`,
            document_id: s.document_id,
            account_id: s.account_id,
            chunk_index: s.chunk_index,
            content: s.content,
            embedding: s.embedding,
            embedding_provider: s.embedding_provider,
            embedding_model: s.embedding_model,
          }))
        staging = []
        indexState.provider = job.provider as EmbeddingIndexState['provider']
        indexState.model = job.model
        indexState.baseUrl = job.base_url
        job.status = 'completed'
        return Promise.resolve({ error: null })
      }
      return Promise.resolve({ data: null, error: null })
    },
  }

  return {
    db: db as unknown as SupabaseClient,
    indexState,
    getChunks: () => chunks,
  }
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, opts: { body: string }) => {
      const parsed = JSON.parse(opts.body)
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: (parsed.input as string[]).map((_, i) => ({
            embedding: unitVec(i + 1),
            index: i,
          })),
        }),
      } as unknown as Response
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

describe('Embeddings configuration → ingestion → retrieval → reindex integration', () => {
  it('ingests with OpenAI, falls back to FTS when switched to NVIDIA until reindex, then retrieves semantically with NVIDIA', async () => {
    const { db, indexState, getChunks } = makeIntegrationDb()

    const openAiCfg: EmbeddingConfig = {
      provider: 'openai',
      model: 'text-embedding-3-small',
      baseUrl: null,
      apiKey: 'sk-openai',
      dimensions: EMBEDDING_DIMENSIONS,
    }

    // 1. Ingest with OpenAI
    await ingestDocument(
      db,
      'acct-1',
      { embeddingConfig: openAiCfg, index: indexState },
      'doc-1',
      'Free express shipping on orders over 50 dollars.',
    )
    expect(indexState.provider).toBe('openai')
    expect(getChunks()[0].embedding_provider).toBe('openai')

    // 2. Retrieve with OpenAI
    const openAiHits = await retrieveKnowledge(
      db,
      'acct-1',
      { embeddingConfig: openAiCfg, index: indexState },
      'delivery threshold',
    )
    expect(openAiHits).toEqual([
      'Free express shipping on orders over 50 dollars.',
    ])

    // 3. Switch configuration to NVIDIA NIM without reindexing yet
    const nvidiaCfg: EmbeddingConfig = {
      provider: 'nvidia',
      model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      apiKey: 'nvapi-key',
      dimensions: EMBEDDING_DIMENSIONS,
    }

    const fetchMock = vi.mocked(fetch)
    const callsBeforeSwitch = fetchMock.mock.calls.length

    // Querying with a keyword match still succeeds via FTS without calling NVIDIA embeddings on old OpenAI index!
    const fallbackHits = await retrieveKnowledge(
      db,
      'acct-1',
      { embeddingConfig: nvidiaCfg, index: indexState },
      'shipping',
    )
    expect(fallbackHits).toEqual([
      'Free express shipping on orders over 50 dollars.',
    ])
    expect(fetchMock.mock.calls.length).toBe(callsBeforeSwitch)

    // 4. Run staged reindex to migrate to NVIDIA NIM
    const { job, docsWithChunks } = await startReindexJob(db, {
      accountId: 'acct-1',
      userId: 'user-1',
      embeddingConfig: nvidiaCfg,
    })
    const completed = await executeReindexJob(db, {
      jobId: job.id,
      accountId: 'acct-1',
      embeddingConfig: nvidiaCfg,
      docsWithChunks,
    })
    expect(completed.status).toBe('completed')
    expect(indexState.provider).toBe('nvidia')
    expect(getChunks()[0].embedding_provider).toBe('nvidia')

    // 5. Retrieve semantically with NVIDIA NIM (passing input_type: 'query')
    const nvidiaHits = await retrieveKnowledge(
      db,
      'acct-1',
      { embeddingConfig: nvidiaCfg, index: indexState },
      'delivery threshold',
    )
    expect(nvidiaHits).toEqual([
      'Free express shipping on orders over 50 dollars.',
    ])
    const lastCall = fetchMock.mock.calls.at(-1)!
    expect(lastCall[0]).toBe('https://integrate.api.nvidia.com/v1/embeddings')
    expect(JSON.parse(lastCall[1]!.body as string).input_type).toBe('query')
  })
})
