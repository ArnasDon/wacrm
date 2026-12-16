import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  requireRole: vi.fn(),
  getCurrentAccount: vi.fn(),
  update: vi.fn(),
  db: vi.fn(),
  readAccount: vi.fn(),
  validateAiCredentials: vi.fn(),
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: h.requireRole,
  getCurrentAccount: h.getCurrentAccount,
  toErrorResponse: vi.fn(),
}))
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: h.db }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: vi.fn(),
  RATE_LIMITS: {},
}))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'key', encrypt: vi.fn() }))
vi.mock('@/lib/ai/validate', () => ({ validateAiCredentials: h.validateAiCredentials }))
vi.mock('@/lib/ai/embeddings', () => ({ embedTexts: vi.fn() }))

import { GET, POST } from './route'

const SETTINGS = {
  auto_reply_max_per_conversation: 50,
  context_messages: 75,
  reply_read_images: false,
  reply_read_pdfs: true,
  summary_read_images: true,
  summary_read_pdfs: false,
  summary_on_close: true,
  summary_daily_enabled: true,
  summary_daily_time: '21:30',
  summary_time_zone: 'America/Santiago',
}

function updateConfig(settings: Record<string, unknown>) {
  return POST(new Request('http://localhost/api/ai/config', {
    method: 'POST',
    body: JSON.stringify({ provider: 'openai', model: 'gpt-test', ...settings }),
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  const chain = {
    select: () => chain,
    update: h.update,
    eq: h.readAccount,
    maybeSingle: async () => ({
      data: {
        id: 'config-1',
        provider: 'openai',
        model: 'gpt-test',
        api_key: 'encrypted',
        embeddings_api_key: 'encrypted-embeddings',
        ...SETTINGS,
      },
    }),
  }
  h.update.mockReturnValue(chain)
  h.readAccount.mockReturnValue(chain)
  const account = {
    supabase: { from: () => chain },
    accountId: 'account-1',
    userId: 'admin-1',
    role: 'admin',
  }
  h.db.mockReturnValue(account.supabase)
  h.requireRole.mockResolvedValue(account)
  h.getCurrentAccount.mockResolvedValue(account)
})

describe('AI account configuration', () => {
  it('rejects changing integration credentials when the operator is an admin', async () => {
    const response = await updateConfig({ api_key: 'replacement' })
    expect(response.status).toBe(403)
    expect(h.update).not.toHaveBeenCalled()
    expect(h.validateAiCredentials).not.toHaveBeenCalled()
  })

  it('returns the account settings and keeps both stored keys out of the response', async () => {
    const response = await GET()
    expect(response.status).toBe(200)
    const config = await response.json()
    expect(config).toMatchObject({ ...SETTINGS, has_key: true, has_embeddings_key: true })
    expect(config).not.toHaveProperty('api_key')
    expect(config).not.toHaveProperty('embeddings_api_key')
    expect(h.readAccount).toHaveBeenCalledWith('account_id', 'account-1')
  })

  it('saves independent attachment and schedule choices for the current account', async () => {
    const response = await updateConfig(SETTINGS)
    expect(response.status).toBe(200)
    expect(h.requireRole).toHaveBeenCalledWith('admin')
    expect(h.update).toHaveBeenCalledWith(expect.objectContaining(SETTINGS))
    expect(h.readAccount).toHaveBeenLastCalledWith('account_id', 'account-1')
    expect(h.validateAiCredentials).not.toHaveBeenCalled()
  })

  it('bounds automatic replies at 50 and preserves settings omitted by older callers', async () => {
    const response = await updateConfig({ auto_reply_max_per_conversation: 90 })
    expect(response.status).toBe(200)
    const changes = h.update.mock.calls[0][0]
    expect(changes.auto_reply_max_per_conversation).toBe(50)
    expect(changes).not.toHaveProperty('context_messages')
    expect(changes).not.toHaveProperty('reply_read_images')
    expect(changes).not.toHaveProperty('summary_on_close')
  })

  it.each([
    { context_messages: 0 },
    { reply_read_pdfs: 'true' },
    { summary_daily_time: '24:00' },
    { summary_time_zone: '+02:00' },
    { summary_time_zone: 'America/NoSuchZone' },
  ])('rejects invalid settings %j before writing', async (settings) => {
    const response = await updateConfig(settings)
    expect(response.status).toBe(400)
    expect(h.update).not.toHaveBeenCalled()
  })
})
