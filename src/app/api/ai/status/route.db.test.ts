import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

import { admin, createChat, createCompany, dropCompany, must, type Company, type Member } from '@/test/db/harness'

const session = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => session.client }))

import { GET } from './route'

let a: Company
let b: Company
beforeAll(async () => {
  a = await createCompany('st-a')
  b = await createCompany('st-b')
})
afterAll(async () => {
  await dropCompany(a)
  await dropCompany(b)
})

const configure = (fields: Record<string, unknown> = {}) => must(admin.from('ai_configs').upsert({
  account_id: a.accountId, provider: 'openai', model: 'm', api_key: 'cifrada', is_active: true, auto_reply_enabled: true,
  ...fields,
}, { onConflict: 'account_id' }).select('account_id'))
const automation = (fields: Record<string, unknown> = {}) => must(admin.from('automations').insert({
  account_id: a.accountId, user_id: a.ownerId, name: 'Fuera de horario', trigger_type: 'new_message_received',
  trigger_config: {}, is_active: true, ...fields,
}).select('id').single())
const update = (id: string, fields: Record<string, unknown>) =>
  must(admin.from('conversations').update(fields).eq('id', id).select('id'))

beforeEach(async () => {
  session.client = a.members.agent.client
  await admin.from('automations').delete().eq('account_id', a.accountId)
  await configure()
})

async function ask(conversation?: string, member: Member = a.members.agent) {
  session.client = member.client
  const response = await GET(new Request(`http://localhost/api/ai/status${conversation ? `?conversation=${conversation}` : ''}`))
  return { status: response.status, body: await response.json() }
}

describe('GET /api/ai/status (PROD-001)', () => {
  test('activa: nada la detiene', async () => {
    const { conversationId } = await createChat(a)
    expect((await ask(conversationId)).body).toEqual({
      state: 'active', reason: null, source: null, automation: null, resumesAt: null, last: null,
    })
  })

  test('inhibida: una automatización de mensajes activa la calla en todos los chats', async () => {
    const { conversationId } = await createChat(a)
    const { id } = await automation()
    const expected = {
      state: 'inhibited', reason: 'automation_active', source: 'automation',
      automation: { id, name: 'Fuera de horario' },
    }
    expect((await ask(conversationId)).body).toMatchObject(expected)
    expect((await ask()).body).toMatchObject(expected)
  })

  test('una automatización apagada o de otro tipo no la detiene', async () => {
    const { conversationId } = await createChat(a)
    await automation({ is_active: false })
    await automation({ trigger_type: 'tag_added' })
    expect((await ask(conversationId)).body.state).toBe('active')
  })

  test('en pausa: dice el motivo y cuándo termina sola', async () => {
    const { conversationId } = await createChat(a)
    await update(conversationId, { ai_autoreply_disabled: true, ai_pause_reason: 'complaint' })
    expect((await ask(conversationId)).body).toMatchObject({
      state: 'paused', reason: 'complaint', source: 'conversation', resumesAt: null,
    })
    await update(conversationId, { ai_pause_reason: 'technical' })
    const { body } = await ask(conversationId)
    expect(body).toMatchObject({ state: 'paused', reason: 'technical' })
    const minutes = (new Date(body.resumesAt).getTime() - Date.now()) / 60_000
    expect(minutes).toBeGreaterThan(13)
    expect(minutes).toBeLessThanOrEqual(15.1)
  })

  test('en pausa con una automatización activa: informa de las dos cosas', async () => {
    const { conversationId } = await createChat(a)
    await update(conversationId, { ai_autoreply_disabled: true, ai_pause_reason: 'manual' })
    await automation()
    expect((await ask(conversationId)).body).toMatchObject({
      state: 'paused', reason: 'manual', automation: { name: 'Fuera de horario' },
    })
  })

  test('asignada a una persona: la IA no contesta', async () => {
    const { conversationId } = await createChat(a)
    await update(conversationId, { assigned_agent_id: a.members.agent.userId })
    expect((await ask(conversationId)).body).toMatchObject({ state: 'paused', reason: 'assigned' })
  })

  test.each([
    ['disabled', { is_active: false }],
    ['auto_reply_disabled', { auto_reply_enabled: false }],
  ])('apagada: %s', async (reason, fields) => {
    const { conversationId } = await createChat(a)
    await configure(fields)
    expect((await ask(conversationId)).body).toMatchObject({ state: 'off', reason, source: 'account' })
  })

  test('sin configurar', async () => {
    await must(admin.from('ai_configs').delete().eq('account_id', a.accountId).select('account_id'))
    expect((await ask()).body).toMatchObject({ state: 'off', reason: 'not_configured' })
  })

  test('dice qué pasó con el último mensaje (OBS-001)', async () => {
    const { conversationId } = await createChat(a)
    await must(admin.from('ai_reply_dispatches').insert({
      account_id: a.accountId, conversation_id: conversationId, source_kind: 'message', source_id: 'm1',
      activity_at: new Date().toISOString(), outcome: 'rate_limited',
    }).select('id'))
    expect((await ask(conversationId)).body).toMatchObject({ state: 'active', last: { outcome: 'rate_limited', errorCode: null } })
  })

  test('otra empresa no ve el chat, y la respuesta no lleva secretos', async () => {
    const { conversationId } = await createChat(a)
    expect((await ask(conversationId, b.members.owner)).status).toBe(404)
    expect((await ask('no-es-un-id')).status).toBe(400)
    expect(JSON.stringify((await ask(conversationId)).body)).not.toContain('cifrada')
  })
})
