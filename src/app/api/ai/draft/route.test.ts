import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  requireRole: vi.fn(),
  loadAiConfig: vi.fn(),
  buildConversationContext: vi.fn(),
  retrieveKnowledge: vi.fn(),
  generateReply: vi.fn(),
  logAiUsage: vi.fn(),
}))

vi.mock('@/lib/auth/permissions-server', () => ({ requirePermission: h.requireRole, assertAccountPermission: vi.fn() }))
vi.mock('@/lib/auth/account', () => ({ requireRole: h.requireRole, toErrorResponse: vi.fn() }))
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: h.loadAiConfig }))
vi.mock('@/lib/ai/context', () => ({ buildConversationContext: h.buildConversationContext }))
vi.mock('@/lib/ai/knowledge', () => ({ retrieveKnowledge: h.retrieveKnowledge }))
vi.mock('@/lib/ai/generate', () => ({ generateReply: h.generateReply }))
vi.mock('@/lib/ai/usage', () => ({ logAiUsage: h.logAiUsage }))
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  RATE_LIMITS: {},
  rateLimitResponse: vi.fn(),
}))

import { POST } from './route'

beforeEach(() => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { id: '11111111-1111-4111-8111-111111111111' }, error: null }),
  }
  h.requireRole.mockResolvedValue({
    supabase: { from: () => chain }, accountId: 'acct-1', userId: 'user-1',
  })
  h.loadAiConfig.mockResolvedValue({
    provider: 'openai', model: 'gpt-test', systemPrompt: 'In automatic replies output [[HANDOFF]] when unsure.',
  })
  h.buildConversationContext.mockResolvedValue([{ role: 'user', content: 'catálogo capilar' }])
  h.retrieveKnowledge.mockResolvedValue(['Catálogo capilar: https://example.com/capilar'])
  h.generateReply.mockResolvedValue({ text: 'Aquí tienes el catálogo capilar.', handoff: false, usage: null })
  h.logAiUsage.mockResolvedValue(undefined)
})

function request() {
  return new Request('http://localhost/api/ai/draft', {
    method: 'POST', body: JSON.stringify({ conversation_id: '11111111-1111-4111-8111-111111111111' }),
  })
}

describe('POST /api/ai/draft', () => {
  it('returns a draft with retrieved knowledge and an explicit draft-mode instruction', async () => {
    const response = await POST(request())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ draft: 'Aquí tienes el catálogo capilar.' })
    const { systemPrompt } = h.generateReply.mock.calls[0][0]
    expect(systemPrompt).toContain('https://example.com/capilar')
    expect(systemPrompt).toContain('Current mode: draft.')
    expect(systemPrompt.indexOf('Current mode: draft.')).toBeGreaterThan(systemPrompt.indexOf('In automatic replies'))
  })

  it('reports a human-review request instead of succeeding with an empty draft', async () => {
    h.generateReply.mockResolvedValue({ text: '', handoff: true, usage: null })
    const response = await POST(request())
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ code: 'handoff_required' })
  })

  it('rejects any other empty draft', async () => {
    h.generateReply.mockResolvedValue({ text: '   ', handoff: false, usage: null })
    const response = await POST(request())
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ code: 'empty_response' })
  })
})
