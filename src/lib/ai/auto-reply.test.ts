import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiConfig, ChatMessage } from './types'
import { DEFAULT_AI_ACCOUNT_SETTINGS } from './settings'

const mocks = vi.hoisted(() => ({
  config: vi.fn(), context: vi.fn(), knowledge: vi.fn(), memory: vi.fn(),
  generate: vi.fn(), send: vi.fn(), rpc: vi.fn(), push: vi.fn(),
  responders: vi.fn(), proposal: vi.fn(), inboundText: vi.fn(), pause: vi.fn(), outcome: vi.fn(),
}))

vi.mock('./config', () => ({ loadAiConfig: mocks.config }))
vi.mock('./context', () => ({ buildConversationContext: mocks.context }))
vi.mock('./knowledge', () => ({ retrieveKnowledge: mocks.knowledge }))
vi.mock('./commercial-memory', async (getModule) => ({
  ...await getModule<typeof import('./commercial-memory')>(), loadContactMemory: mocks.memory,
}))
vi.mock('./generate', () => ({ generateReply: mocks.generate }))
vi.mock('./usage', () => ({ logAiUsage: vi.fn() }))
vi.mock('@/lib/flows/meta-send', () => ({ engineSendText: mocks.send }))
vi.mock('@/lib/push/deliver', () => ({ sendAccountPush: mocks.push }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: () => ({ success: true }), RATE_LIMITS: {} }))
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'ai_learning_proposals') return { insert: mocks.proposal }
      if (table === 'messages') {
        const chain = { select: () => chain, eq: () => chain, limit: () => chain, maybeSingle: async () => ({ data: { content_text: mocks.inboundText() } }) }
        return chain
      }
      if (table === 'ai_reply_dispatches') {
        return { update: (row: { outcome: string }) => { mocks.outcome(row.outcome); return { eq: async () => ({ error: null }) } } }
      }
      if (table === 'conversations') {
        const filters: unknown[] = []
        const chain = {
          update: (values: unknown) => { filters.push(values); return chain },
          eq: () => chain, in: (_column: string, reasons: string[]) => { filters.push(reasons); return chain }, select: () => chain,
          maybeSingle: async () => ({ data: mocks.pause(...filters), error: null }),
        }
        return chain
      }
      if (table !== 'automations') throw new Error(`Unexpected table: ${table}`)
      const chain = { select: () => chain, eq: () => chain, in: () => chain, limit: mocks.responders }
      return chain
    },
    rpc: mocks.rpc,
  }),
}))

import { dispatchInboundToAiReply } from './auto-reply'
import { isSafeMemoryValue, isScrubbedLearning, validatedCandidates } from './commercial-memory'

const args = {
  accountId: 'account', conversationId: 'conversation', contactId: 'contact', configOwnerUserId: 'operator',
  source: { kind: 'message' as const, id: 'turn-1', activityAt: '2026-01-01T12:00:00Z' },
}
let decision: 'reply' | 'limit' | null
let canReserve: boolean
let request: { dispatch_id: string; notice: boolean; recipients: string[] } | null

function config(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    ...DEFAULT_AI_ACCOUNT_SETTINGS, provider: 'openai', model: 'test', apiKey: 'test',
    systemPrompt: null, isActive: true, autoReplyEnabled: true, handoffAgentId: null, embeddingsApiKey: null,
    ...overrides,
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  decision = 'reply'
  canReserve = true
  request = { dispatch_id: 'claim-1', notice: true, recipients: ['agent'] }
  mocks.rpc.mockImplementation((name, params) => {
    if (name === 'begin_ai_reply') return { maybeSingle: async () => ({
      data: decision ? { dispatch_id: 'claim-1', decision } : null, error: null,
    }) }
    if (name === 'reserve_ai_reply') return { data: canReserve, error: null }
    if (name === 'finish_ai_handoff') return { data: ['agent'], error: null }
    if (name === 'remember_ai_contact') return { error: null }
    if (name === 'transfer_ai_request') return { maybeSingle: async () => ({ data: request, error: null }) }
    if (name === 'record_ai_reply_skip') { mocks.outcome(params.p_outcome); return { error: null } }
    throw new Error(`Unexpected RPC: ${name}`)
  })
  mocks.responders.mockResolvedValue({ data: [], error: null })
  mocks.config.mockResolvedValue(config())
  mocks.context.mockResolvedValue([{ role: 'user', content: 'Hola' }] satisfies ChatMessage[])
  mocks.knowledge.mockResolvedValue([])
  mocks.memory.mockResolvedValue([])
  mocks.generate.mockResolvedValue({ text: '¿Qué necesitas cotizar?', handoff: false })
  mocks.proposal.mockResolvedValue({ error: null })
})

describe('automatic reply with commercial continuity', () => {
  it('carries the correction and prior request in the same thread and reserves once', async () => {
    const messages = [
      { role: 'user', content: 'Quiero cotizar cinco unidades.' },
      { role: 'assistant', content: 'Anoté tu solicitud.' },
      { role: 'user', content: 'En realidad, necesito siete.' },
    ] satisfies ChatMessage[]
    mocks.context.mockResolvedValue(messages)
    mocks.config.mockResolvedValue(config({ systemPrompt: 'Después del cierre, deriva siempre a un agente.' }))
    mocks.generate.mockResolvedValue({ text: 'Actualizo tu solicitud a siete unidades.', handoff: false })

    await dispatchInboundToAiReply(args)

    expect(mocks.generate).toHaveBeenCalledWith(expect.objectContaining({
      messages, systemPrompt: expect.stringContaining('On a later message, continue in the same thread'),
    }))
    expect(mocks.rpc).toHaveBeenCalledWith('begin_ai_reply', {
      p_account: 'account', p_conversation: 'conversation', p_contact: 'contact',
      p_source: 'turn-1', p_kind: 'message', p_activity: '2026-01-01T12:00:00Z',
    })
    expect(mocks.send).toHaveBeenCalledOnce()
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({
      text: 'Actualizo tu solicitud a siete unidades.', conversationId: 'conversation',
    }))
    expect(mocks.proposal).not.toHaveBeenCalled()
  })

  it.each(['protected pause', 'assignment', 'duplicate'])('respects a discarded claim for %s', async () => {
    decision = null
    await dispatchInboundToAiReply(args)
    expect(mocks.generate).not.toHaveBeenCalled()
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('turns a pause that would expire into a protected one after a complaint', async () => {
    request = null
    mocks.inboundText.mockReturnValue('Quiero poner un reclamo')
    mocks.pause.mockReturnValue({ id: 'conversation', assigned_agent_id: null })
    await dispatchInboundToAiReply(args)
    expect(mocks.pause).toHaveBeenCalledWith(
      expect.objectContaining({ ai_pause_reason: 'complaint' }), ['reply_limit', 'technical', 'inactive', 'commercial_closed'])
    expect(mocks.push).toHaveBeenCalledWith(expect.objectContaining({ kind: 'transfer', userIds: undefined }))
    expect(mocks.send).not.toHaveBeenCalled()

    mocks.pause.mockClear()
    mocks.inboundText.mockReturnValue('Gracias')
    await dispatchInboundToAiReply(args)
    expect(mocks.pause).not.toHaveBeenCalled()
  })

  it('remembers a request for a person made one message earlier', async () => {
    mocks.context.mockResolvedValue([
      { role: 'assistant', content: '¿Qué necesitas?' },
      { role: 'user', content: 'Quiero hablar con una persona' }, { role: 'user', content: 'Es urgente' },
    ])
    await dispatchInboundToAiReply(args)
    expect(mocks.generate).not.toHaveBeenCalled()
    expect(mocks.rpc).toHaveBeenCalledWith('finish_ai_handoff', expect.objectContaining({ p_reason: 'human_requested' }))
  })

  it('honors a competing inbound that invalidated the first claim', async () => {
    canReserve = false
    await dispatchInboundToAiReply(args)
    expect(mocks.generate).toHaveBeenCalledOnce()
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('notifies the customer and routes the limit to the human queue', async () => {
    decision = 'limit'
    await dispatchInboundToAiReply(args)
    expect(mocks.generate).not.toHaveBeenCalled()
    expect(mocks.send).toHaveBeenCalledOnce()
    const finishIndex = mocks.rpc.mock.calls.findIndex(([name]) => name === 'finish_ai_handoff')
    expect(mocks.send.mock.invocationCallOrder[0]).toBeLessThan(mocks.rpc.mock.invocationCallOrder[finishIndex])
    expect(mocks.rpc).toHaveBeenCalledWith('finish_ai_handoff', expect.objectContaining({ p_reason: 'reply_limit' }))
    expect(mocks.push).toHaveBeenCalledWith(expect.objectContaining({ userIds: ['agent'], kind: 'transfer' }))
  })

  it('protects an explicit medical query, even with a photo and exhausted cap', async () => {
    decision = 'limit'
    mocks.inboundText.mockReturnValue('¿Qué dosis me recomiendas?')
    await dispatchInboundToAiReply({ ...args, inboundMedia: { type: 'image', hasCaption: true } })
    expect(mocks.generate).not.toHaveBeenCalled()
    expect(mocks.rpc).toHaveBeenCalledWith('transfer_ai_request', expect.objectContaining({ p_reason: 'medical' }))
  })

  it('preserves the transfer when the WhatsApp notice fails', async () => {
    mocks.inboundText.mockReturnValue('Quiero hablar con una persona.')
    mocks.send.mockRejectedValueOnce(new Error())
    await dispatchInboundToAiReply(args)
    expect(mocks.push).toHaveBeenCalledWith(expect.objectContaining({ userIds: ['agent'], kind: 'transfer' }))
    expect(mocks.rpc).toHaveBeenCalledWith('transfer_ai_request', expect.objectContaining({ p_reason: 'human_requested' }))
  })

  it('protects an attempted unsupported price commitment', async () => {
    mocks.generate.mockResolvedValue({ text: 'El precio final es $500.', handoff: false })
    await dispatchInboundToAiReply(args)
    expect(mocks.send).toHaveBeenCalledOnce()
    expect(mocks.send).not.toHaveBeenCalledWith(expect.objectContaining({ text: 'El precio final es $500.' }))
    expect(mocks.rpc).toHaveBeenCalledWith('finish_ai_handoff', expect.objectContaining({ p_reason: 'needs_human' }))
  })

  it('records a technical pause after provider failure', async () => {
    mocks.generate.mockRejectedValue(new Error())
    await dispatchInboundToAiReply(args)
    expect(mocks.rpc).toHaveBeenCalledWith('finish_ai_handoff', expect.objectContaining({ p_reason: 'technical' }))
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('uses account-specific context settings and reconsiders unsupported media handoffs', async () => {
    mocks.config.mockResolvedValue(config({ contextMessages: 50, replyReadPdfs: true }))
    mocks.generate.mockResolvedValueOnce({ text: '', handoff: true })
      .mockResolvedValueOnce({ text: '¿Puedes indicar el código del producto?', handoff: false })
    await dispatchInboundToAiReply({ ...args, inboundMedia: { type: 'image', hasCaption: false } })
    expect(mocks.context).toHaveBeenCalledWith(expect.anything(), 'conversation', 50, {
      accountId: 'account', readImages: true, readPdfs: true,
    }, 'turn-1')
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(mocks.send).toHaveBeenCalledOnce()
  })

  it('skips disabled automatic replies, incompatible captionless media and deterministic responders', async () => {
    mocks.config.mockResolvedValueOnce(null)
    await dispatchInboundToAiReply(args)
    mocks.config.mockResolvedValueOnce(config({ replyReadImages: false }))
    await dispatchInboundToAiReply({ ...args, inboundMedia: { type: 'image', hasCaption: false } })
    mocks.responders.mockResolvedValueOnce({ data: [{ id: 'automation' }], error: null })
    await dispatchInboundToAiReply(args)
    expect(mocks.rpc).not.toHaveBeenCalledWith('begin_ai_reply', expect.anything())
    expect(mocks.send).not.toHaveBeenCalled()
    expect(mocks.outcome.mock.calls.flat()).toEqual(['ai_off', 'attachment_unsupported', 'automation_active'])
  })

  it('records an empty conversation as the reason for staying quiet', async () => {
    mocks.context.mockResolvedValue([])
    await dispatchInboundToAiReply(args)
    expect(mocks.outcome).toHaveBeenCalledExactlyOnceWith('empty_context')
  })

  it('uses account and contact scoped memory and stores only verified, explicit commercial facts', async () => {
    mocks.memory.mockResolvedValue(['name: "Ana"'])
    mocks.knowledge.mockResolvedValue(['Productos de la línea solar.'])
    mocks.context.mockResolvedValue([{ role: 'user', content: 'Me interesa la crema solar.' }])
    mocks.generate.mockResolvedValue({
      text: '¿Cuántas unidades quieres cotizar?', handoff: false, learningOpportunity: 'gap',
      memoryCandidates: [{ kind: 'product', value: 'crema solar' }, { kind: 'preference', value: 'algo inventado' }],
    })
    await dispatchInboundToAiReply(args)
    expect(mocks.memory).toHaveBeenCalledWith(expect.anything(), 'account', 'contact')
    expect(mocks.generate).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('name: "Ana"'),
    }))
    expect(mocks.rpc).toHaveBeenCalledWith('remember_ai_contact', expect.objectContaining({
      p_account: 'account', p_contact: 'contact', p_values: { product: 'crema solar' },
    }))
    expect(mocks.proposal).toHaveBeenCalledWith(expect.objectContaining({
      account_id: 'account', source: 'gap', content: '',
    }))
  })

  it('acknowledges a verified missed call without adding it to the message context', async () => {
    await dispatchInboundToAiReply({ ...args, source: { kind: 'missed_call', id: 'call-id' } })
    expect(mocks.context).not.toHaveBeenCalled()
    expect(mocks.generate).not.toHaveBeenCalled()
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.stringContaining('No pudimos atender tu llamada'),
    }))
  })
})

describe('protected commercial data', () => {
  it('excludes payment, credentials, health and settled commercial terms', () => {
    for (const value of ['mi contraseña', 'diabetes', 'mi cuenta bancaria', 'descuento', 'tres unidades', 'USD 40']) {
      expect(isSafeMemoryValue('interest', value)).toBe(false)
    }
    expect(validatedCandidates([{ kind: 'name', value: 'Ana' }], 'Soy Ana, mi diagnóstico es diabetes')).toEqual({})
  })

  it('requires sanitized review text', () => {
    expect(isScrubbedLearning('Responder a Ana Ibarra', 'Ana Ibarra')).toBe(false)
    expect(isScrubbedLearning('Escribir a contacto@example.com')).toBe(false)
    expect(isScrubbedLearning('Preguntar presentación y cantidad solicitada')).toBe(true)
  })
})
