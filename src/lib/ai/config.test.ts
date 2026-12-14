import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => `plain:${v}`,
}))

const adminMock = vi.fn()
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => adminMock(),
}))

import { loadAiConfig } from './config'

const eqCalls: Array<[string, unknown]> = []

function dbReturning(row: Record<string, unknown> | null) {
  const chain: Record<string, unknown> = {
    from: () => chain,
    select: () => chain,
    eq: (col: string, val: unknown) => {
      eqCalls.push([col, val])
      return chain
    },
    maybeSingle: () => Promise.resolve({ data: row, error: null }),
  }
  return chain
}

const ROW = {
  provider: 'openai',
  model: 'gpt-x',
  base_url: null,
  api_key: 'enc-key',
  system_prompt: null,
  is_active: false,
  auto_reply_enabled: false,
  auto_reply_max_per_conversation: 3,
  embeddings_api_key: null,
}

beforeEach(() => {
  eqCalls.length = 0
  adminMock.mockReset()
})

describe('loadAiConfig requireActive', () => {
  it('returns null for an inactive config by default', async () => {
    adminMock.mockReturnValue(dbReturning(ROW))
    expect(await loadAiConfig('acct')).toBeNull()
  })

  it('returns the config when requireActive is false (Playground path)', async () => {
    adminMock.mockReturnValue(dbReturning(ROW))
    const config = await loadAiConfig('acct', { requireActive: false })
    expect(config).not.toBeNull()
    expect(config!.provider).toBe('openai')
    expect(config!.baseUrl).toBeNull()
    expect(config!.apiKey).toBe('plain:enc-key')
  })

  it('returns null when there is no row', async () => {
    adminMock.mockReturnValue(dbReturning(null))
    expect(await loadAiConfig('acct', { requireActive: false })).toBeNull()
  })

  it('reads through the service-role client scoped by account_id', async () => {
    adminMock.mockReturnValue(dbReturning(ROW))
    await loadAiConfig('acct-123', { requireActive: false })
    expect(adminMock).toHaveBeenCalled()
    expect(eqCalls).toContainEqual(['account_id', 'acct-123'])
  })
})
