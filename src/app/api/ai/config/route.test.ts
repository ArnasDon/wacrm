import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  requireRole: vi.fn(),
  validateAiCredentials: vi.fn(),
  embedTexts: vi.fn(),
  isDeliverableUrl: vi.fn(async () => true),
  row: null as Record<string, unknown> | null,
  upserted: null as Record<string, unknown> | null,
}))

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: mocks.getCurrentAccount,
  requireRole: mocks.requireRole,
  toErrorResponse: vi.fn((err: unknown) =>
    Response.json({ error: String(err) }, { status: 500 }),
  ),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  encrypt: (v: string) => `enc:${v}`,
  decrypt: (v: string) => v.replace(/^enc:/, ''),
}))

vi.mock('@/lib/ai/validate', () => ({
  validateAiCredentials: mocks.validateAiCredentials,
}))

vi.mock('@/lib/ai/embeddings', () => ({
  EMBEDDING_MODEL: 'text-embedding-3-small',
  embedTexts: mocks.embedTexts,
}))

vi.mock('@/lib/webhooks/ssrf', () => ({
  isDeliverableUrl: mocks.isDeliverableUrl,
}))

vi.mock('@/lib/ai/config', () => ({
  isMissingSchemaError: (err: unknown) => {
    if (!err || typeof err !== 'object') return false
    const code = (err as { code?: string }).code
    return code === '42703' || code === '42P01' || code === 'PGRST205' || code === 'PGRST202'
  },
}))

import { GET, POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function makeDb() {
  return {
    from: (table: string) => {
      if (table === 'ai_configs') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({ data: mocks.row, error: null }),
            }),
          }),
          update: (payload: Record<string, unknown>) => {
            mocks.upserted = payload
            return { eq: () => Promise.resolve({ error: null }) }
          },
          insert: (payload: Record<string, unknown>) => {
            mocks.upserted = payload
            return Promise.resolve({ error: null })
          },
        }
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: null, error: null }),
            }),
          }),
        }),
      }
    },
  }
}

beforeEach(() => {
  __resetRateLimitForTests()
  mocks.row = null
  mocks.upserted = null
  mocks.validateAiCredentials.mockReset()
  mocks.validateAiCredentials.mockResolvedValue(undefined)
  mocks.embedTexts.mockReset()
  mocks.embedTexts.mockResolvedValue([Array(1536).fill(0.1)])
  mocks.isDeliverableUrl.mockResolvedValue(true)
  const db = makeDb()
  mocks.getCurrentAccount.mockResolvedValue({
    supabase: db,
    accountId: 'acct-1',
  })
  mocks.requireRole.mockResolvedValue({
    supabase: db,
    accountId: 'acct-1',
    userId: 'user-1',
  })
})

describe('/api/ai/config', () => {
  it('GET never returns stored API keys and returns embedding metadata', async () => {
    mocks.row = {
      provider: 'anthropic',
      base_url: null,
      model: 'claude-haiku-4-5-20251001',
      api_key: 'enc:sk-ant-secret',
      embeddings_api_key: 'enc:nvapi-secret',
      embeddings_provider: 'nvidia',
      embeddings_model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
      embeddings_base_url: 'https://integrate.api.nvidia.com/v1',
      embeddings_dimensions: 1536,
      embeddings_index_provider: 'openai',
      embeddings_index_model: 'text-embedding-3-small',
      embeddings_index_base_url: null,
      embeddings_indexed_at: '2026-01-01T00:00:00Z',
    }

    const res = await GET()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.has_key).toBe(true)
    expect(body.has_embeddings_key).toBe(true)
    expect(body.api_key).toBeUndefined()
    expect(body.embeddings_api_key).toBeUndefined()
    expect(body.embeddings_provider).toBe('nvidia')
    expect(body.embeddings_dimensions).toBe(1536)
  })

  it('GET falls back gracefully to legacy columns when migration 045 has not been applied', async () => {
    let call = 0
    const db = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: () => {
              call += 1
              if (call === 1) {
                return Promise.resolve({
                  data: null,
                  error: { code: '42703', message: 'column does not exist' },
                })
              }
              return Promise.resolve({
                data: {
                  provider: 'openai',
                  base_url: null,
                  model: 'gpt-5.4-mini',
                  api_key: 'enc:sk-chat',
                  embeddings_api_key: null,
                },
                error: null,
              })
            },
          }),
        }),
      }),
    }
    mocks.getCurrentAccount.mockResolvedValueOnce({
      supabase: db,
      accountId: 'acct-1',
    })

    const res = await GET()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.configured).toBe(true)
    expect(body.migration_pending).toBe(true)
    expect(body.embeddings_provider).toBe('openai')
  })

  it('POST validates and saves independent NVIDIA embedding settings and flags reindex_required without reindexing', async () => {
    mocks.row = {
      id: 'cfg-1',
      provider: 'anthropic',
      base_url: null,
      model: 'claude-haiku-4-5-20251001',
      api_key: 'enc:sk-ant-secret',
      embeddings_api_key: 'enc:sk-old-openai',
      embeddings_provider: 'openai',
      embeddings_model: 'text-embedding-3-small',
      embeddings_base_url: null,
      embeddings_index_provider: 'openai',
      embeddings_index_model: 'text-embedding-3-small',
      embeddings_index_base_url: null,
      embeddings_indexed_at: '2026-01-01T00:00:00Z',
    }

    const req = new Request('http://localhost/api/ai/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'anthropic',
        model: 'claude-haiku-4-5-20251001',
        embeddings_provider: 'nvidia',
        embeddings_model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
        embeddings_base_url: 'https://integrate.api.nvidia.com/v1',
        embeddings_dimensions: 1536,
        embeddings_send_dimensions: true,
        embeddings_api_key: 'nvapi-new-key',
      }),
    })

    const res = await POST(req)
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.success).toBe(true)
    expect(json.reindex_required).toBe(true)
    expect(mocks.embedTexts).toHaveBeenCalledWith(
      {
        provider: 'nvidia',
        model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        apiKey: 'nvapi-new-key',
        dimensions: 1536,
        sendDimensions: true,
      },
      ['ping'],
      { inputType: 'query', maxRetries: 0 },
    )
    expect(mocks.upserted?.embeddings_api_key).toBe('enc:nvapi-new-key')
  })

  it('POST rejects reuse of Anthropic chat key for embeddings', async () => {
    mocks.row = {
      id: 'cfg-1',
      provider: 'anthropic',
      base_url: null,
      model: 'claude-haiku-4-5-20251001',
      api_key: 'enc:sk-ant-secret',
      embeddings_api_key: null,
    }

    const req = new Request('http://localhost/api/ai/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'anthropic',
        model: 'claude-haiku-4-5-20251001',
        embeddings_provider: 'openai',
        embeddings_model: 'text-embedding-3-small',
        reuse_chat_api_key: true,
      }),
    })

    const res = await POST(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.code).toBe('incompatible_credentials')
  })

  it('POST allows reuse of compatible NVIDIA chat key for NVIDIA embeddings', async () => {
    mocks.row = {
      id: 'cfg-1',
      provider: 'openai_compatible',
      base_url: 'https://integrate.api.nvidia.com/v1',
      model: 'meta/llama-3.3-70b-instruct',
      api_key: 'enc:nvapi-chat-key',
      embeddings_api_key: null,
    }

    const req = new Request('http://localhost/api/ai/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai_compatible',
        base_url: 'https://integrate.api.nvidia.com/v1',
        model: 'meta/llama-3.3-70b-instruct',
        embeddings_provider: 'nvidia',
        embeddings_model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
        reuse_chat_api_key: true,
      }),
    })

    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(mocks.embedTexts).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'nvidia',
        apiKey: 'nvapi-chat-key',
      }),
      ['ping'],
      { inputType: 'query', maxRetries: 0 },
    )
    expect(mocks.upserted?.embeddings_api_key).toBe('enc:nvapi-chat-key')
  })

  it('POST rejects non-1536 dimensions', async () => {
    const req = new Request('http://localhost/api/ai/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai',
        model: 'gpt-5.4-mini',
        api_key: 'sk-chat',
        embeddings_provider: 'openai',
        embeddings_model: 'text-embedding-3-small',
        embeddings_dimensions: 1024,
      }),
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
  })
})
