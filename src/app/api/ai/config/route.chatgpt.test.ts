// AG LABS: the ChatGPT subscription through upstream's config route.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  stored: null as Record<string, unknown> | null,
  validateCalls: [] as { provider: string; apiKey: string; baseUrl: string | null }[],
  updates: [] as Record<string, unknown>[],
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}))

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => {
    throw new Error('not used')
  },
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'user-1',
    role: 'admin',
    supabase: {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: h.stored, error: null }),
          }),
        }),
        update: (patch: Record<string, unknown>) => ({
          eq: async () => {
            h.updates.push(patch)
            return { error: null }
          },
        }),
      }),
    },
  }),
  toErrorResponse: (err: unknown) => ({
    body: { error: err instanceof Error ? err.message : 'error' },
    status: 403,
  }),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (value: string) => `plain:${value}`,
  encrypt: (value: string) => `enc:${value}`,
}))

vi.mock('@/lib/ai/validate', () => ({
  validateAiCredentials: async (cfg: { provider: string; apiKey: string; baseUrl: string | null }) => {
    h.validateCalls.push({ provider: cfg.provider, apiKey: cfg.apiKey, baseUrl: cfg.baseUrl })
  },
}))

vi.mock('@/lib/ai/embeddings', () => ({
  embedTexts: async () => [],
}))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function post(body: Record<string, unknown>) {
  return POST(
    new Request('http://t/api/ai/config', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  __resetRateLimitForTests()
  h.validateCalls = []
  h.updates = []
  h.stored = {
    id: 'cfg-1',
    provider: 'chatgpt',
    model: 'gpt-6.1-sol',
    base_url: null,
    api_key: 'stored-credential',
  }
})

const base = {
  provider: 'chatgpt',
  model: 'gpt-6.1-sol',
  system_prompt: 'Barbearia',
  is_active: true,
  auto_reply_enabled: false,
  auto_reply_max_per_conversation: 3,
}

describe('POST /api/ai/config with a ChatGPT subscription', () => {
  it('keeps the signed-in credential when only the prompt changes', async () => {
    const res = await post(base)
    expect(res.status).toBe(200)
    expect(h.validateCalls).toEqual([])
    expect(h.updates[0]).toMatchObject({ provider: 'chatgpt', system_prompt: 'Barbearia' })
    expect(h.updates[0]).not.toHaveProperty('api_key')
  })

  it('validates a new model with the stored credential', async () => {
    const res = await post({ ...base, model: 'gpt-6-luna' })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toEqual([{ provider: 'chatgpt', apiKey: 'plain:stored-credential', baseUrl: null }])
  })

  it('never takes a typed key for it', async () => {
    const res = await post({ ...base, api_key: 'sk-typed' })
    expect(res.status).toBe(400)
    expect(h.updates).toEqual([])
  })

  it('cannot switch to it without signing in', async () => {
    h.stored = { id: 'cfg-1', provider: 'openai', model: 'gpt-5.4-mini', base_url: null, api_key: 'sk' }
    const res = await post(base)
    expect(res.status).toBe(400)
    expect(h.updates).toEqual([])
  })
})
