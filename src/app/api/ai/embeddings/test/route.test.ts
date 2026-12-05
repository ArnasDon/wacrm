import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  embedTexts: vi.fn(),
  isDeliverableUrl: vi.fn(async () => true),
  row: null as Record<string, unknown> | null,
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: mocks.requireRole,
  toErrorResponse: vi.fn((err: unknown) =>
    Response.json({ error: String(err) }, { status: 500 }),
  ),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => v.replace(/^enc:/, ''),
}))

vi.mock('@/lib/ai/embeddings', () => ({
  embedTexts: mocks.embedTexts,
}))

vi.mock('@/lib/webhooks/ssrf', () => ({
  isDeliverableUrl: mocks.isDeliverableUrl,
}))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

beforeEach(() => {
  __resetRateLimitForTests()
  mocks.row = null
  mocks.embedTexts.mockReset()
  mocks.embedTexts.mockResolvedValue([Array(1536).fill(0.1)])
  mocks.isDeliverableUrl.mockResolvedValue(true)
  const supabase = {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => Promise.resolve({ data: mocks.row, error: null }),
        }),
      }),
    }),
  }
  mocks.requireRole.mockResolvedValue({
    supabase,
    accountId: 'acct-1',
    userId: 'user-1',
  })
})

describe('POST /api/ai/embeddings/test', () => {
  it('tests candidate NVIDIA config and returns 1536 dimensions', async () => {
    const req = new Request('http://localhost/api/ai/embeddings/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'nvidia',
        model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
        api_key: 'nvapi-test',
        dimensions: 1536,
        send_dimensions: true,
      }),
    })

    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, dimensions: 1536 })
    expect(mocks.embedTexts).toHaveBeenCalledWith(
      {
        provider: 'nvidia',
        model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        apiKey: 'nvapi-test',
        dimensions: 1536,
        sendDimensions: true,
      },
      ['ping'],
      { inputType: 'query', maxRetries: 0 },
    )
  })

  it('rejects private/SSRF base URLs before testing', async () => {
    mocks.isDeliverableUrl.mockResolvedValueOnce(false)
    const req = new Request('http://localhost/api/ai/embeddings/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai_compatible',
        model: 'custom-embed',
        base_url: 'https://127.0.0.1/v1',
        api_key: 'sk-test',
      }),
    })

    const res = await POST(req)
    expect(res.status).toBe(400)
    expect(mocks.embedTexts).not.toHaveBeenCalled()
  })

  it('rejects non-1536 dimensions', async () => {
    const req = new Request('http://localhost/api/ai/embeddings/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai',
        model: 'text-embedding-3-small',
        dimensions: 768,
        api_key: 'sk-test',
      }),
    })

    const res = await POST(req)
    expect(res.status).toBe(400)
    expect(mocks.embedTexts).not.toHaveBeenCalled()
  })

  it('supports testing with compatible stored chat credentials when requested', async () => {
    mocks.row = {
      provider: 'openai',
      base_url: null,
      api_key: 'enc:sk-stored-chat',
      embeddings_api_key: null,
    }
    const req = new Request('http://localhost/api/ai/embeddings/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai',
        model: 'text-embedding-3-small',
        reuse_chat_api_key: true,
      }),
    })

    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(mocks.embedTexts).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: 'sk-stored-chat' }),
      ['ping'],
      { inputType: 'query', maxRetries: 0 },
    )
  })
})
