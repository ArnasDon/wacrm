import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

import { encrypt } from '@/lib/whatsapp/encryption'
import {
  admin, createChat, createCompany, dropCompany, inboundPayload, inRollback, must, nowSeconds, provider,
  textMessage, type Company,
} from '@/test/db/harness'

vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: async () => {} }))

const { processWebhook } = await import('@/lib/whatsapp/webhook-processing')
const { dispatchInboundToAiReply } = await import('./auto-reply')

let company: Company
beforeAll(async () => { company = await createCompany('ia') })
afterAll(() => dropCompany(company))

const configure = (fields: Record<string, unknown> = {}) => must(admin.from('ai_configs').upsert({
  account_id: company.accountId, provider: 'openai', model: 'm', api_key: encrypt('k'),
  is_active: true, auto_reply_enabled: true, auto_reply_resume_idle: true, ...fields,
}, { onConflict: 'account_id' }).select('account_id'))

/** Respuestas HTTP del proveedor, en orden; al agotarse contesta bien. */
let failures: Array<number | 'timeout'> = []
let aiCalls = 0
const harnessFetch = globalThis.fetch
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (String(input).includes('/chat/completions')) {
    aiCalls++
    const failure = failures.shift()
    if (failure === 'timeout') throw new DOMException('tarde', 'TimeoutError')
    if (failure) return Response.json({ error: { message: 'texto del proveedor' } }, { status: failure })
  }
  return harnessFetch(input, init)
}) as typeof fetch
afterAll(() => { globalThis.fetch = harnessFetch })

beforeEach(async () => {
  provider.reset()
  failures = []
  aiCalls = 0
  await admin.from('automations').delete().eq('account_id', company.accountId)
  await configure()
})

let seq = 0
const newId = () => `wamid.IA${Date.now()}${++seq}`
async function write(phone: string, text: string, at = nowSeconds()) {
  const id = newId()
  await processWebhook(inboundPayload(company, textMessage(phone, text, id, at)) as never)
  return id
}
const sent = (phone: string) => provider.sentTo(phone).map((body) => body.text?.body as string)
const chatState = (id: string) => must(admin.from('conversations')
  .select('ai_autoreply_disabled, ai_pause_reason').eq('id', id).single())
/** La consulta del criterio de OBS-001: un wamid, un motivo. */
const outcome = (wamid: string) => must(admin.from('ai_reply_dispatches')
  .select('outcome, reason, error_code').eq('source_id', wamid).single())
const alerts = async (conversationId: string) => (await must(admin.from('notifications')
  .select('user_id').eq('conversation_id', conversationId).eq('type', 'ai_handoff'))).length

const NOTICE = expect.stringContaining('te paso con una persona')

describe('una persona contesta primero (BIZ-004)', () => {
  const answer = (conversationId: string, sender_id: string | null = company.members.agent.userId) =>
    must(admin.from('messages').insert({
      conversation_id: conversationId, sender_type: 'agent', sender_id, content_type: 'text', content_text: 'Te atiendo yo',
    }).select('id'))

  test('durante la generación: la respuesta automática no sale', async () => {
    const { phone, conversationId } = await createChat(company)
    provider.ai = async () => {
      await answer(conversationId)
      return 'Respuesta automática'
    }
    const id = await write(phone, 'cuál es el precio')
    expect(sent(phone)).toEqual([])
    expect(await outcome(id)).toMatchObject({ outcome: 'human_replied' })
  })

  test('mientras WhatsApp acepta su mensaje, aún sin guardar: tampoco sale', async () => {
    const { phone, conversationId } = await createChat(company)
    provider.ai = async () => {
      // Así lo avisa el envío del equipo antes de llamar a Meta.
      await must(admin.from('conversations').update({ ai_dispatch_id: null }).eq('id', conversationId).select('id'))
      return 'Respuesta automática'
    }
    const id = await write(phone, 'cuál es el precio')
    expect(sent(phone)).toEqual([])
    expect(await outcome(id)).toMatchObject({ outcome: 'human_replied' })
  })

  test('un envío de la API, sin autor, no es una persona: la IA contesta', async () => {
    const { phone, conversationId } = await createChat(company)
    provider.ai = async () => {
      await answer(conversationId, null)
      return 'Respuesta automática'
    }
    await write(phone, 'cuál es el precio')
    expect(sent(phone)).toEqual(['Respuesta automática'])
  })

  test('antes del mensaje del cliente: la IA contesta', async () => {
    const { phone, conversationId } = await createChat(company)
    await answer(conversationId)
    await write(phone, 'gracias, y el horario', nowSeconds() + 1)
    expect(sent(phone)).toEqual(['Respuesta de la IA'])
  })

  test('después de la respuesta automática: queda como respondido', async () => {
    const { phone, conversationId } = await createChat(company)
    const id = await write(phone, 'hola')
    await answer(conversationId)
    expect(sent(phone)).toEqual(['Respuesta de la IA'])
    expect(await outcome(id)).toMatchObject({ outcome: 'replied' })
  })
})

describe('una petición de persona transfiere sea cual sea su hora (BIZ-005)', () => {
  const REQUEST = 'quiero hablar con una persona'

  test.each([['mismo segundo', 0], ['entrega retrasada', -30]])('%s que la respuesta anterior', async (_name, shift) => {
    const { phone, conversationId } = await createChat(company)
    await write(phone, 'hola, info')
    const id = await write(phone, REQUEST, nowSeconds() + shift)
    expect(sent(phone)).toEqual(['Respuesta de la IA', NOTICE])
    expect(await chatState(conversationId)).toEqual({ ai_autoreply_disabled: true, ai_pause_reason: 'human_requested' })
    expect(await outcome(id)).toMatchObject({ outcome: 'transferred', reason: 'human_requested' })
    expect(await alerts(conversationId)).toBe(4)
  })

  test.each([[[REQUEST, 'es urgente']], [['es urgente', REQUEST]]])('dos mensajes simultáneos: %j', async (texts) => {
    const { phone, conversationId } = await createChat(company)
    await write(phone, 'hola')
    const at = nowSeconds()
    await Promise.all(texts.map((text) => write(phone, text, at)))
    expect(await chatState(conversationId)).toMatchObject({ ai_pause_reason: 'human_requested' })
    expect(sent(phone).filter((text) => text.includes('te paso con una persona'))).toHaveLength(1)
    expect(sent(phone).at(-1)).toEqual(NOTICE)
  })

  test('un mensaje posterior ya atendido no la anula', async () => {
    const { phone, conversationId } = await createChat(company)
    await write(phone, 'es urgente')
    await write(phone, REQUEST, nowSeconds() - 5)
    expect(await chatState(conversationId)).toMatchObject({ ai_pause_reason: 'human_requested' })
  })

  test('el modelo recibe el mensaje de origen al final', async () => {
    const { phone } = await createChat(company)
    await write(phone, 'hola')
    let roles: string[] = []
    provider.ai = async (body) => {
      roles = (body as { messages: { role: string }[] }).messages.map((message) => message.role)
      return 'ok'
    }
    await write(phone, '¿tienen stock?', nowSeconds())
    expect(roles.at(-1)).toBe('user')
  })

  test('si una persona ya contestó, pausa sin enviar el aviso', async () => {
    const { phone, conversationId } = await createChat(company)
    const at = nowSeconds() - 5
    await must(admin.from('messages').insert({
      conversation_id: conversationId, sender_type: 'agent', sender_id: company.ownerId,
      content_type: 'text', content_text: 'Aquí estoy',
    }).select('id'))
    await write(phone, REQUEST, at)
    expect(sent(phone)).toEqual([])
    expect(await chatState(conversationId)).toMatchObject({ ai_pause_reason: 'human_requested' })
  })
})

describe('un fallo del proveedor no apaga el chat un día (SRE-004)', () => {
  test.each([[503], [429], ['timeout' as const]])('%s y después éxito: contesta una vez', async (failure) => {
    const { phone } = await createChat(company)
    failures = [failure]
    const id = await write(phone, 'hola')
    expect(sent(phone)).toEqual(['Respuesta de la IA'])
    expect(aiCalls).toBe(2)
    expect(await outcome(id)).toMatchObject({ outcome: 'replied' })
  })

  test('si persiste, pausa, y vuelve sola a los 15 minutos', async () => {
    const { phone, conversationId } = await createChat(company)
    failures = [503, 503]
    await write(phone, 'hola')
    expect(aiCalls).toBe(2)
    expect(await chatState(conversationId)).toMatchObject({ ai_pause_reason: 'technical' })

    const waiting = await write(phone, 'sigo aquí')
    expect(sent(phone)).toEqual([])
    expect(await outcome(waiting)).toMatchObject({ outcome: 'paused', reason: 'technical' })

    await must(admin.from('conversations').update({ ai_paused_at: new Date(Date.now() - 15 * 60_000 - 1000).toISOString() })
      .eq('id', conversationId).select('id'))
    await write(phone, '¿hola?')
    expect(sent(phone)).toEqual(['Respuesta de la IA'])
  })

  test('una clave rechazada no se reintenta', async () => {
    const { phone } = await createChat(company)
    failures = [401, 401]
    await write(phone, 'hola')
    expect(aiCalls).toBe(1)
  })

  test('un envío ambiguo a WhatsApp no se repite', async () => {
    const { phone } = await createChat(company)
    provider.meta = () => Response.json({ error: { message: 'caído' } }, { status: 503 })
    const id = await write(phone, 'hola')
    expect(sent(phone)).toHaveLength(1)
    expect(await outcome(id)).toMatchObject({ outcome: 'failed', error_code: 'whatsapp_send_failed' })
  })
})

describe('cada silencio tiene motivo (OBS-001)', () => {
  test('cinco fallos, cinco códigos, y el registro no repite textos ajenos', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const codes: string[] = []
      for (const failure of [503, 429, 401, 'timeout', 'token'] as const) {
        const { phone } = await createChat(company)
        if (failure === 'token') {
          provider.meta = () => Response.json({ error: { message: 'Error validating access token: Session has expired' } }, { status: 401 })
        } else failures = [failure, failure]
        const { outcome: result, error_code } = await outcome(await write(phone, 'texto privado'))
        expect(result).toBe('failed')
        codes.push(error_code)
      }
      expect(codes).toEqual(['provider_error', 'rate_limited', 'invalid_key', 'timeout', 'whatsapp_token'])
      const logged = JSON.stringify(log.mock.calls)
      expect(logged).toContain(company.accountId)
      expect(logged).not.toMatch(/texto privado|texto del proveedor|wamid/)
    } finally {
      log.mockRestore()
    }
  })

  test('IA apagada', async () => {
    const { phone } = await createChat(company)
    await configure({ auto_reply_enabled: false })
    expect(await outcome(await write(phone, 'hola'))).toMatchObject({ outcome: 'ai_off' })
  })

  test('automatización activa', async () => {
    const { phone } = await createChat(company)
    await must(admin.from('automations').insert({
      account_id: company.accountId, user_id: company.ownerId, name: 'x', trigger_type: 'keyword_match',
      trigger_config: { keywords: ['nunca'] }, is_active: true,
    }).select('id'))
    expect(await outcome(await write(phone, 'hola'))).toMatchObject({ outcome: 'automation_active' })
    expect(sent(phone)).toEqual([])
  })

  test('asignado, en pausa y demasiado antiguo', async () => {
    const { phone, conversationId } = await createChat(company)
    const set = (fields: Record<string, unknown>) =>
      must(admin.from('conversations').update(fields).eq('id', conversationId).select('id'))
    expect(await outcome(await write(phone, 'hola', nowSeconds() - 25 * 3600))).toMatchObject({ outcome: 'too_old' })
    await set({ assigned_agent_id: company.members.agent.userId })
    expect(await outcome(await write(phone, 'hola'))).toMatchObject({ outcome: 'assigned' })
    await set({ assigned_agent_id: null, ai_autoreply_disabled: true, ai_pause_reason: 'manual' })
    expect(await outcome(await write(phone, 'hola'))).toMatchObject({ outcome: 'paused', reason: 'manual' })
  })

  test('un mensaje más nuevo toma el turno', async () => {
    const { phone } = await createChat(company)
    let second: Promise<string> | undefined
    provider.ai = async () => {
      if (!second) {
        second = write(phone, 'mejor dicho, otra cosa', nowSeconds() + 1)
        await second
      }
      return 'Respuesta de la IA'
    }
    const first = await write(phone, 'una cosa')
    expect(await outcome(first)).toMatchObject({ outcome: 'superseded' })
    expect(await outcome(await second!)).toMatchObject({ outcome: 'replied' })
    expect(sent(phone)).toHaveLength(1)
  })

  test('límite por minuto de la empresa', async () => {
    const busy = await createCompany('ia-lim')
    try {
      await must(admin.from('ai_configs').insert({
        account_id: busy.accountId, provider: 'openai', model: 'm', api_key: encrypt('k'), is_active: true, auto_reply_enabled: true,
      }).select('account_id'))
      const { checkRateLimit, RATE_LIMITS } = await import('@/lib/rate-limit')
      while (checkRateLimit(`ai-autoreply:${busy.accountId}`, RATE_LIMITS.aiAutoReplyAccount).success);
      const { phone } = await createChat(busy)
      const id = newId()
      await processWebhook(inboundPayload(busy, textMessage(phone, 'hola', id)) as never)
      expect(await outcome(id)).toMatchObject({ outcome: 'rate_limited' })
    } finally {
      await dropCompany(busy)
    }
  })

  test('descartado antes de empezar: el mismo mensaje todavía puede atenderse una vez', async () => {
    const { phone, conversationId, contactId } = await createChat(company)
    await configure({ auto_reply_enabled: false })
    const id = await write(phone, 'hola')
    await configure()
    const args = {
      accountId: company.accountId, conversationId, contactId, configOwnerUserId: company.ownerId,
      source: { kind: 'message' as const, id },
    }
    await dispatchInboundToAiReply(args)
    await dispatchInboundToAiReply(args)
    expect(sent(phone)).toEqual(['Respuesta de la IA'])
    expect(await outcome(id)).toMatchObject({ outcome: 'replied' })
  })

  test('los miembros no leen ni escriben este registro', async () => {
    const { error } = await company.members.owner.client.from('ai_reply_dispatches').select('id').limit(1)
    expect(error?.code).toBe('42501')
    await inRollback(async (db, as) => {
      await as(company.ownerId)
      await expect(db.query(`select public.record_ai_reply_skip(null, null, 'message', 'x', now(), 'ai_off')`))
        .rejects.toMatchObject({ code: '42501' })
    })
  })
})
