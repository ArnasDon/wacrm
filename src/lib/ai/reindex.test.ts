import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({ embedTexts: vi.fn() }))
vi.mock('./embeddings', () => ({
  embedTexts: h.embedTexts,
  toVectorLiteral: (v: number[]) => `[${v.join(',')}]`,
  sanitizeEmbeddingError: (msg: string) => msg,
}))

import {
  getLatestReindexJob,
  startReindexJob,
  executeReindexJob,
  type ReindexJobRecord,
} from './reindex'
import { EMBEDDING_DIMENSIONS, type EmbeddingConfig } from './types'

interface ReindexFakeState {
  docs: { id: string; content: string }[]
  jobs: ReindexJobRecord[]
  staging: Record<string, unknown>[]
  activeChunks: Record<string, unknown>[]
  committedJobId: string | null
}

function makeDb(initial?: Partial<ReindexFakeState>) {
  const state: ReindexFakeState = {
    docs: [
      { id: 'doc-1', content: 'First policy document' },
      { id: 'doc-2', content: 'Second FAQ document' },
    ],
    jobs: [],
    staging: [],
    activeChunks: [
      {
        id: 'old-chunk-1',
        document_id: 'doc-1',
        embedding_provider: 'openai',
        embedding_model: 'text-embedding-3-small',
      },
    ],
    committedJobId: null,
    ...initial,
  }

  const db = {
    from: (table: string) => {
      if (table === 'ai_knowledge_documents') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => Promise.resolve({ data: state.docs, error: null }),
        }
        return chain
      }

      if (table === 'ai_knowledge_chunk_staging') {
        return {
          insert: (rows: Record<string, unknown>[]) => {
            state.staging.push(...rows)
            return Promise.resolve({ error: null })
          },
          delete: () => {
            const filters: Record<string, string> = {}
            const chain = {
              eq: (col: string, val: string) => {
                filters[col] = val
                return chain
              },
              then: (resolve: (v: { error: null }) => unknown) => {
                state.staging = state.staging.filter(
                  (r) =>
                    (!filters.job_id || r.job_id !== filters.job_id) &&
                    (!filters.account_id || r.account_id !== filters.account_id),
                )
                return resolve({ error: null })
              },
            }
            return chain
          },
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
              maybeSingle: () => {
                const match =
                  state.jobs.find(
                    (j) =>
                      (!filters.id || j.id === filters.id) &&
                      (!filters.account_id || j.account_id === filters.account_id),
                  ) ?? null
                return Promise.resolve({ data: match, error: null })
              },
              single: () => {
                const match =
                  state.jobs.find(
                    (j) =>
                      (!filters.id || j.id === filters.id) &&
                      (!filters.account_id || j.account_id === filters.account_id),
                  ) ?? null
                return Promise.resolve({ data: match, error: null })
              },
            }
            return chain
          },
          insert: (payload: Record<string, unknown>) => {
            const hasRunning = state.jobs.some(
              (j) =>
                j.account_id === payload.account_id && j.status === 'running',
            )
            return {
              select: () => ({
                single: () => {
                  if (hasRunning) {
                    return Promise.resolve({
                      data: null,
                      error: { code: '23505', message: 'duplicate running' },
                    })
                  }
                  const row: ReindexJobRecord = {
                    id: `job-${state.jobs.length + 1}`,
                    account_id: payload.account_id as string,
                    status: 'running',
                    provider: payload.provider as string,
                    model: payload.model as string,
                    base_url: (payload.base_url as string | null) ?? null,
                    dimensions: payload.dimensions as number,
                    total_documents: payload.total_documents as number,
                    processed_documents: 0,
                    total_chunks: payload.total_chunks as number,
                    processed_chunks: 0,
                    error_message: null,
                    started_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                    completed_at: null,
                  }
                  state.jobs.unshift(row)
                  return Promise.resolve({ data: row, error: null })
                },
              }),
            }
          },
          update: (payload: Record<string, unknown>) => {
            const filters: Record<string, string> = {}
            let returning = false
            const chain = {
              eq: (col: string, val: string) => {
                filters[col] = val
                return chain
              },
              select: () => {
                returning = true
                return chain
              },
              maybeSingle: () => {
                const idx = state.jobs.findIndex(
                  (j) =>
                    (!filters.id || j.id === filters.id) &&
                    (!filters.account_id || j.account_id === filters.account_id) &&
                    (!filters.status || j.status === filters.status),
                )
                if (idx >= 0) {
                  state.jobs[idx] = { ...state.jobs[idx], ...payload }
                }
                return Promise.resolve({
                  data: idx >= 0 ? state.jobs[idx] : null,
                  error: null,
                })
              },
              then: (resolve: (v: { error: null }) => unknown) => {
                if (!returning) {
                  for (let i = 0; i < state.jobs.length; i += 1) {
                    const j = state.jobs[i]
                    if (
                      (!filters.id || j.id === filters.id) &&
                      (!filters.account_id ||
                        j.account_id === filters.account_id) &&
                      (!filters.status || j.status === filters.status)
                    ) {
                      state.jobs[i] = { ...j, ...payload }
                    }
                  }
                }
                return resolve({ error: null })
              },
            }
            return chain
          },
        }
      }

      throw new Error(`Unexpected table: ${table}`)
    },
    rpc: (name: string, args: { p_account_id: string; p_job_id: string }) => {
      if (name === 'commit_ai_knowledge_reindex') {
        state.committedJobId = args.p_job_id
        state.activeChunks = state.staging
          .filter((s) => s.job_id === args.p_job_id)
          .map((s) => ({ ...s }))
        state.staging = state.staging.filter((s) => s.job_id !== args.p_job_id)
        const idx = state.jobs.findIndex((j) => j.id === args.p_job_id)
        if (idx >= 0) {
          state.jobs[idx] = {
            ...state.jobs[idx],
            status: 'completed',
            completed_at: new Date().toISOString(),
          }
        }
      }
      return Promise.resolve({ error: null })
    },
  }

  return { db: db as unknown as SupabaseClient, state }
}

const NVIDIA_CFG: EmbeddingConfig = {
  provider: 'nvidia',
  model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
  baseUrl: 'https://integrate.api.nvidia.com/v1',
  apiKey: 'nvapi-test',
  dimensions: EMBEDDING_DIMENSIONS,
}

beforeEach(() => {
  h.embedTexts.mockReset()
  h.embedTexts.mockImplementation(
    async (_cfg: EmbeddingConfig, inputs: string[]) =>
      inputs.map((_, i) => [i, 0.5]),
  )
})

describe('reindex job lifecycle', () => {
  it('stages all batches and commits atomically on full success', async () => {
    const { db, state } = makeDb()
    const { job, docsWithChunks } = await startReindexJob(db, {
      accountId: 'acct-1',
      userId: 'user-1',
      embeddingConfig: NVIDIA_CFG,
    })

    expect(job.status).toBe('running')
    expect(job.total_documents).toBe(2)
    expect(job.total_chunks).toBe(2)

    const completed = await executeReindexJob(db, {
      jobId: job.id,
      accountId: 'acct-1',
      embeddingConfig: NVIDIA_CFG,
      docsWithChunks,
    })

    expect(completed.status).toBe('completed')
    expect(completed.processed_documents).toBe(2)
    expect(completed.processed_chunks).toBe(2)
    expect(state.committedJobId).toBe(job.id)
    expect(state.staging).toHaveLength(0)
    expect(state.activeChunks).toHaveLength(2)
    expect(state.activeChunks[0].embedding_provider).toBe('nvidia')
    expect(h.embedTexts).toHaveBeenCalledWith(
      NVIDIA_CFG,
      ['First policy document'],
      { inputType: 'passage' },
    )
  })

  it('prevents concurrent running reindex jobs', async () => {
    const { db } = makeDb({
      jobs: [
        {
          id: 'job-active',
          account_id: 'acct-1',
          status: 'running',
          provider: 'nvidia',
          model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
          base_url: 'https://integrate.api.nvidia.com/v1',
          dimensions: 1536,
          total_documents: 2,
          processed_documents: 1,
          total_chunks: 2,
          processed_chunks: 1,
          error_message: null,
          started_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          completed_at: null,
        },
      ],
    })

    await expect(
      startReindexJob(db, {
        accountId: 'acct-1',
        userId: 'user-1',
        embeddingConfig: NVIDIA_CFG,
      }),
    ).rejects.toMatchObject({ code: 'reindex_in_progress', status: 409 })
  })

  it('expires stale running jobs so a crashed job does not block recovery', async () => {
    const oldTime = new Date(Date.now() - 20 * 60 * 1000).toISOString()
    const { db } = makeDb({
      jobs: [
        {
          id: 'job-stale',
          account_id: 'acct-1',
          status: 'running',
          provider: 'openai',
          model: 'text-embedding-3-small',
          base_url: null,
          dimensions: 1536,
          total_documents: 2,
          processed_documents: 0,
          total_chunks: 2,
          processed_chunks: 0,
          error_message: null,
          started_at: oldTime,
          updated_at: oldTime,
          completed_at: null,
        },
      ],
    })

    const latest = await getLatestReindexJob(db, 'acct-1')
    expect(latest?.status).toBe('failed')

    const { job } = await startReindexJob(db, {
      accountId: 'acct-1',
      userId: 'user-1',
      embeddingConfig: NVIDIA_CFG,
    })
    expect(job.status).toBe('running')
  })

  it('cleans up staging and preserves the existing index if a mid-job batch fails', async () => {
    const { db, state } = makeDb()
    const { job, docsWithChunks } = await startReindexJob(db, {
      accountId: 'acct-1',
      userId: 'user-1',
      embeddingConfig: NVIDIA_CFG,
    })

    // First document succeeds, second document fails.
    h.embedTexts
      .mockResolvedValueOnce([[1, 0.5]])
      .mockRejectedValueOnce(new Error('provider 503'))

    const failed = await executeReindexJob(db, {
      jobId: job.id,
      accountId: 'acct-1',
      embeddingConfig: NVIDIA_CFG,
      docsWithChunks,
    })

    expect(failed.status).toBe('failed')
    expect(failed.error_message).toContain('provider 503')
    expect(state.committedJobId).toBeNull()
    expect(state.staging).toHaveLength(0)
    // Original OpenAI index remains untouched!
    expect(state.activeChunks).toHaveLength(1)
    expect(state.activeChunks[0].id).toBe('old-chunk-1')
    expect(state.activeChunks[0].embedding_provider).toBe('openai')
  })
})
