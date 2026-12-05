import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/webhooks/ssrf', () => ({
  isDeliverableUrl: vi.fn(async () => true),
}))

import { isDeliverableUrl } from '@/lib/webhooks/ssrf'
import {
  embedTexts,
  sanitizeEmbeddingError,
  toVectorLiteral,
} from './embeddings'
import { AiError, EMBEDDING_DIMENSIONS, type EmbeddingConfig } from './types'

function vec(seed: number, dims: number = EMBEDDING_DIMENSIONS): number[] {
  return Array.from({ length: dims }, (_, idx) => (idx === 0 ? seed : 0.01))
}

function okEmbeddings(
  count: number,
  { shuffle = false, dims = EMBEDDING_DIMENSIONS }: { shuffle?: boolean; dims?: number } = {},
): Response {
  const rows = Array.from({ length: count }, (_, i) => ({
    embedding: vec(i, dims),
    index: i,
  }))
  if (shuffle) rows.reverse()
  return {
    ok: true,
    status: 200,
    json: async () => ({ data: rows }),
  } as unknown as Response
}

function cfg(overrides: Partial<EmbeddingConfig> = {}): EmbeddingConfig {
  return {
    provider: 'openai',
    model: 'text-embedding-3-small',
    baseUrl: null,
    apiKey: 'sk-test-1234567890',
    dimensions: EMBEDDING_DIMENSIONS,
    ...overrides,
  }
}

beforeEach(() => {
  vi.mocked(isDeliverableUrl).mockResolvedValue(true)
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => vi.unstubAllGlobals())

describe('toVectorLiteral', () => {
  it('formats a pgvector literal', () => {
    expect(toVectorLiteral([0.1, 0.2, 0.3])).toBe('[0.1,0.2,0.3]')
  })
})

describe('sanitizeEmbeddingError', () => {
  it('redacts API keys and bearer tokens', () => {
    const out = sanitizeEmbeddingError(
      'Failed with Bearer sk-secret-123456789 and nvapi-abcdef123456',
      'sk-secret-123456789',
    )
    expect(out).not.toContain('sk-secret-123456789')
    expect(out).not.toContain('nvapi-abcdef123456')
    expect(out).toContain('[REDACTED]')
  })
})

describe('embedTexts — providers', () => {
  it('returns [] and makes no request for empty input', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await embedTexts(cfg(), [])).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('calls OpenAI embeddings endpoint with model and input (no input_type)', async () => {
    const fetchMock = vi.fn(
      async (
        _url: string,
        opts: { body: string; redirect?: string; headers: Record<string, string> },
      ) => {
        const n = JSON.parse(opts.body).input.length
        return okEmbeddings(n)
      },
    )
    vi.stubGlobal('fetch', fetchMock)

    const out = await embedTexts(cfg(), ['a', 'b', 'c'], {
      inputType: 'passage',
    })
    expect(out).toHaveLength(3)
    expect(out[0]).toHaveLength(EMBEDDING_DIMENSIONS)
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.openai.com/v1/embeddings')
    expect(opts.redirect).toBe('manual')
    expect(opts.headers.Authorization).toBe('Bearer sk-test-1234567890')
    const body = JSON.parse(opts.body)
    expect(body).toEqual({ model: 'text-embedding-3-small', input: ['a', 'b', 'c'] })
    expect(body.input_type).toBeUndefined()
  })

  it('calls NVIDIA NIM embeddings endpoint with input_type=passage and query', async () => {
    const fetchMock = vi.fn(
      async (
        _url: string,
        opts: { body: string; redirect?: string; headers: Record<string, string> },
      ) => {
        const n = JSON.parse(opts.body).input.length
        return okEmbeddings(n)
      },
    )
    vi.stubGlobal('fetch', fetchMock)

    const nvidiaCfg = cfg({
      provider: 'nvidia',
      model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
      baseUrl: null,
      apiKey: 'nvapi-secret-123456',
    })

    await embedTexts(nvidiaCfg, ['doc chunk'], { inputType: 'passage' })
    await embedTexts(nvidiaCfg, ['search query'], { inputType: 'query' })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://integrate.api.nvidia.com/v1/embeddings',
    )
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
      input: ['doc chunk'],
      input_type: 'passage',
    })
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
      input: ['search query'],
      input_type: 'query',
    })
  })

  it('includes dimensions=1536 in payload only when sendDimensions is enabled', async () => {
    const fetchMock = vi.fn(async (_url: string, opts: { body: string }) => {
      const n = JSON.parse(opts.body).input.length
      return okEmbeddings(n)
    })
    vi.stubGlobal('fetch', fetchMock)

    await embedTexts(
      cfg({
        provider: 'nvidia',
        model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
        sendDimensions: true,
      }),
      ['chunk'],
      { inputType: 'passage' },
    )
    await embedTexts(
      cfg({
        provider: 'openai',
        model: 'text-embedding-3-large',
        sendDimensions: true,
      }),
      ['chunk'],
    )
    await embedTexts(
      cfg({
        provider: 'openai_compatible',
        baseUrl: 'https://embed.example.com/v1',
        model: 'matryoshka-embed',
        sendDimensions: true,
      }),
      ['chunk'],
    )

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
      input: ['chunk'],
      input_type: 'passage',
      dimensions: 1536,
    })
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      model: 'text-embedding-3-large',
      input: ['chunk'],
      dimensions: 1536,
    })
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({
      model: 'matryoshka-embed',
      input: ['chunk'],
      dimensions: 1536,
    })
  })

  it('calls OpenAI-compatible embeddings endpoint with normalized baseUrl', async () => {
    const fetchMock = vi.fn<
      (url: string, opts: { body: string }) => Promise<Response>
    >(async () => okEmbeddings(1))
    vi.stubGlobal('fetch', fetchMock)

    await embedTexts(
      cfg({
        provider: 'openai_compatible',
        baseUrl: 'https://embed.example.com/v1/embeddings/',
        model: 'custom-embed-1536',
      }),
      ['hello'],
      { inputType: 'query' },
    )

    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe('https://embed.example.com/v1/embeddings')
    const body = JSON.parse(opts.body)
    expect(body).toEqual({ model: 'custom-embed-1536', input: ['hello'] })
    expect(body.input_type).toBeUndefined()
  })

  it('splits large inputs into batches of 96 and preserves shuffled index order', async () => {
    const fetchMock = vi.fn(async (_url: string, opts: { body: string }) => {
      const n = JSON.parse(opts.body).input.length
      return okEmbeddings(n, { shuffle: true })
    })
    vi.stubGlobal('fetch', fetchMock)

    const inputs = Array.from({ length: 100 }, (_, i) => `t${i}`)
    const out = await embedTexts(cfg(), inputs)
    expect(out).toHaveLength(100)
    expect(fetchMock).toHaveBeenCalledTimes(2) // 96 + 4
    expect(out[0][0]).toBe(0)
    expect(out[95][0]).toBe(95)
    expect(out[96][0]).toBe(0)
  })
})

describe('embedTexts — validation, SSRF, retries, and errors', () => {
  it('rejects non-1536 dimensions in response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(okEmbeddings(1, { dims: 1024 })),
    )
    await expect(embedTexts(cfg(), ['a'])).rejects.toMatchObject({
      code: 'invalid_dimensions',
    })
  })

  it('rejects non-finite vector values (NaN / Infinity)', async () => {
    const badVec = vec(1)
    badVec[10] = Number.NaN
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ embedding: badVec, index: 0 }] }),
      } as unknown as Response),
    )
    await expect(embedTexts(cfg(), ['a'])).rejects.toMatchObject({
      code: 'embeddings_malformed',
    })
  })

  it('rejects missing/duplicate indices and count mismatches', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          data: [{ embedding: vec(0) }, { embedding: vec(1) }],
        }),
      } as unknown as Response),
    )
    await expect(embedTexts(cfg(), ['a', 'b'])).rejects.toBeInstanceOf(AiError)

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ data: [] }),
      } as unknown as Response),
    )
    await expect(embedTexts(cfg(), ['a', 'b'])).rejects.toBeInstanceOf(AiError)
  })

  it('maps 401 to invalid_key without retrying and redacts key', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: { message: 'bad key sk-test-1234567890' } }),
    } as unknown as Response)
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      embedTexts(cfg(), ['a'], { maxRetries: 2, retryDelayMs: 0 }),
    ).rejects.toMatchObject({
      code: 'invalid_key',
      status: 401,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('retries transient 429/500 responses up to maxRetries', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: async () => ({ error: { message: 'rate limit' } }),
      } as unknown as Response)
      .mockResolvedValueOnce(okEmbeddings(1))
    vi.stubGlobal('fetch', fetchMock)

    const out = await embedTexts(cfg(), ['a'], {
      maxRetries: 2,
      retryDelayMs: 0,
    })
    expect(out).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('blocks SSRF / unsafe redirects before or during outbound fetch', async () => {
    vi.mocked(isDeliverableUrl).mockResolvedValue(false)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      embedTexts(
        cfg({
          provider: 'openai_compatible',
          baseUrl: 'https://127.0.0.1/v1',
        }),
        ['a'],
      ),
    ).rejects.toMatchObject({ code: 'invalid_base_url' })
    expect(fetchMock).not.toHaveBeenCalled()

    vi.mocked(isDeliverableUrl).mockResolvedValue(true)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 302,
        json: async () => ({}),
      } as unknown as Response),
    )
    await expect(
      embedTexts(
        cfg({
          provider: 'openai_compatible',
          baseUrl: 'https://embed.example.com/v1',
        }),
        ['a'],
      ),
    ).rejects.toMatchObject({ code: 'unsafe_redirect' })
  })

  it('enforces input length limits', async () => {
    await expect(
      embedTexts(cfg(), ['x'.repeat(32_001)]),
    ).rejects.toMatchObject({ code: 'input_too_large' })
  })
})
