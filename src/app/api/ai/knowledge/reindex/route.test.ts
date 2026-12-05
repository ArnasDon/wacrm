import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  requireRole: vi.fn(),
  loadEmbeddingsConfig: vi.fn(),
  getKnowledgeIndexStatus: vi.fn(),
  getLatestReindexJob: vi.fn(),
  startReindexJob: vi.fn(),
  executeReindexJob: vi.fn(),
  afterCallbacks: [] as (() => Promise<void>)[],
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return {
    ...actual,
    after: (fn: () => Promise<void>) => {
      mocks.afterCallbacks.push(fn)
    },
  }
})

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: mocks.getCurrentAccount,
  requireRole: mocks.requireRole,
  toErrorResponse: vi.fn((err: unknown) =>
    Response.json({ error: String(err) }, { status: 500 }),
  ),
}))

vi.mock('@/lib/ai/config', () => ({
  loadEmbeddingsConfig: mocks.loadEmbeddingsConfig,
}))

vi.mock('@/lib/ai/knowledge', () => ({
  getKnowledgeIndexStatus: mocks.getKnowledgeIndexStatus,
}))

vi.mock('@/lib/ai/reindex', () => ({
  getLatestReindexJob: mocks.getLatestReindexJob,
  startReindexJob: mocks.startReindexJob,
  executeReindexJob: mocks.executeReindexJob,
}))

vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({ name: 'admin-client' }),
}))

import { GET, POST } from './route'
import { AiError, EMBEDDING_DIMENSIONS } from '@/lib/ai/types'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

beforeEach(() => {
  __resetRateLimitForTests()
  mocks.afterCallbacks = []
  mocks.getCurrentAccount.mockResolvedValue({
    supabase: { name: 'ssr-client' },
    accountId: 'acct-1',
  })
  mocks.requireRole.mockResolvedValue({
    supabase: { name: 'ssr-client' },
    accountId: 'acct-1',
    userId: 'user-1',
  })
  mocks.loadEmbeddingsConfig.mockResolvedValue({
    config: {
      provider: 'nvidia',
      model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      apiKey: 'nvapi-x',
      dimensions: EMBEDDING_DIMENSIONS,
    },
    index: {
      provider: 'openai',
      model: 'text-embedding-3-small',
      baseUrl: null,
      indexedAt: null,
    },
    corrupt: false,
  })
  mocks.getKnowledgeIndexStatus.mockResolvedValue({
    mismatch: true,
    reindexRequired: true,
  })
  mocks.getLatestReindexJob.mockResolvedValue(null)
  mocks.startReindexJob.mockResolvedValue({
    job: { id: 'job-1', status: 'running' },
    docsWithChunks: [{ id: 'doc-1', chunks: ['hello'] }],
  })
  mocks.executeReindexJob.mockResolvedValue({ id: 'job-1', status: 'completed' })
})

describe('/api/ai/knowledge/reindex', () => {
  it('GET returns index status and latest job', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.indexStatus).toMatchObject({
      mismatch: true,
      reindexRequired: true,
    })
  })

  it('POST requires an embeddings key', async () => {
    mocks.loadEmbeddingsConfig.mockResolvedValue({
      config: null,
      index: { provider: null, model: null, baseUrl: null, indexedAt: null },
      corrupt: false,
    })
    const res = await POST()
    expect(res.status).toBe(400)
  })

  it('POST starts tracked reindex job via after() and returns 202', async () => {
    const res = await POST()
    expect(res.status).toBe(202)
    const json = await res.json()
    expect(json.started).toBe(true)
    expect(json.job.id).toBe('job-1')
    expect(mocks.afterCallbacks).toHaveLength(1)

    await mocks.afterCallbacks[0]()
    expect(mocks.executeReindexJob).toHaveBeenCalledWith(
      { name: 'admin-client' },
      expect.objectContaining({
        jobId: 'job-1',
        accountId: 'acct-1',
      }),
    )
  })

  it('POST returns 409 when a reindex job is already running', async () => {
    mocks.startReindexJob.mockRejectedValue(
      new AiError('A reindex job is already running.', {
        code: 'reindex_in_progress',
        status: 409,
      }),
    )
    const res = await POST()
    expect(res.status).toBe(409)
  })
})
