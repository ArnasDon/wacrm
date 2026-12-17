import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { admin, createChat, createCompany, dropCompany, must, ROLES, type Company } from '@/test/db/harness'
import { loadActivity, loadConversationsSeries, loadMetrics, loadPipelineDonut, loadResponseTime } from './queries'

const ZONE = 'America/Lima'
const day = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(date)
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000)

let company: Company
let other: Company
beforeAll(async () => {
  company = await createCompany('panel')
  other = await createCompany('panel-otra')
  await createChat(company)
}, 120_000)
afterAll(async () => {
  await dropCompany(company)
  await dropCompany(other)
})

// El panel se detiene ante un error: un rol sin acceso a una tabla debe
// recibir una lista vacía, no un rechazo.
it.each(ROLES)('el panel carga entero con el rol %s', async (role) => {
  const db = company.members[role].client
  const [metrics, series, , , activity] = await Promise.all([
    loadMetrics(db), loadConversationsSeries(db, 7), loadPipelineDonut(db), loadResponseTime(db), loadActivity(db, 50),
  ])
  expect(metrics.newContactsToday.current).toBe(1)
  expect(series).toHaveLength(7)
  expect(activity).toContainEqual(expect.objectContaining({ text: 'contact', values: { who: 'Cliente sintético' } }))
})

describe('con más filas de las que da la API de una vez (BE-002)', () => {
  const base = () => ({ account_id: company.accountId, user_id: company.ownerId })
  // De ahora hacia atrás, cada 5 minutos: 1.500 mensajes en más de 5 días.
  const sent = Array.from({ length: 1500 }, (_, i) => ({ at: minutesAgo(2 + i * 5), sender: i % 3 === 0 ? 'customer' : i % 3 === 1 ? 'agent' : 'bot' }))

  beforeAll(async () => {
    const { conversationId } = await createChat(company)
    for (let i = 0; i < sent.length; i += 500) {
      await must(admin.from('messages').insert(sent.slice(i, i + 500).map(({ at, sender }) => ({
        conversation_id: conversationId, sender_type: sender, content_type: 'text', content_text: 'hola', created_at: at.toISOString(),
      }))).select('id'))
    }
    const pipeline = await must(admin.from('pipelines').insert({ ...base(), name: 'Ventas' }).select('id').single())
    const stages = await must(admin.from('pipeline_stages').insert([
      { pipeline_id: pipeline.id, name: 'Nuevo', position: 0 }, { pipeline_id: pipeline.id, name: 'Cierre', position: 1 },
    ]).select('id, position').order('position'))
    // 1..2.500 suman 3.126.250, como en la empresa de prueba de la auditoría.
    const deals = Array.from({ length: 2500 }, (_, i) => ({
      ...base(), pipeline_id: pipeline.id, stage_id: stages[i % 2].id, title: 'Venta', value: i + 1, currency: 'USD', status: 'open',
    }))
    deals.push({ ...deals[0], value: 400_000, currency: 'COP' }, { ...deals[0], value: 7, currency: 'usd', status: 'won' })
    for (let i = 0; i < deals.length; i += 500) await must(admin.from('deals').insert(deals.slice(i, i + 500)).select('id'))
  }, 120_000)

  it.each(ROLES)('el rol %s ve la suma de todos los negocios, por moneda', async (role) => {
    const db = company.members[role].client
    const [metrics, donut] = await Promise.all([loadMetrics(db), loadPipelineDonut(db)])
    expect(metrics.openDealsCount).toBe(2501)
    expect(metrics.openDeals).toEqual([
      { currency: 'USD', value: 3_126_250, deals: 2500 },
      { currency: 'COP', value: 400_000, deals: 1 },
    ])
    expect(Object.fromEntries(donut.rings.map(({ currency, totalValue }) => [currency, totalValue]))).toEqual({ USD: 3_126_250, COP: 400_000 })
    expect(donut.rings.find(({ currency }) => currency === 'USD')!.stages.map(({ name, dealCount }) => [name, dealCount]))
      .toEqual([['Nuevo', 1250], ['Cierre', 1250]])
  })

  it('la serie cuenta cada mensaje en su día de la empresa, también los últimos', async () => {
    const series = await loadConversationsSeries(company.members.agent.client, 7)
    const expected = new Map(series.map(({ day: key }) => [key, { incoming: 0, outgoing: 0 }]))
    for (const { at, sender } of sent) {
      const bucket = expected.get(day(at))
      if (bucket) bucket[sender === 'customer' ? 'incoming' : 'outgoing'] += 1
    }
    expect(series.map(({ day: key, incoming, outgoing }) => [key, { incoming, outgoing }])).toEqual([...expected])
    expect(series.at(-1)!.day).toBe(day(new Date()))
    expect(series.reduce((sum, point) => sum + point.incoming + point.outgoing, 0)).toBe(1500)
  })

  it('el tiempo de respuesta sale de todos los mensajes', async () => {
    const { buckets, thisWeekAvg, lastWeekAvg } = await loadResponseTime(company.members.agent.client)
    // Orden real: bot, agente, cliente. Cada cliente recibe respuesta a los 5 minutos, menos el último.
    expect(buckets.map(({ dow }) => dow)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(buckets.reduce((sum, { samples }) => sum + samples, 0)).toBe(499)
    for (const average of [thisWeekAvg, lastWeekAvg, ...buckets.map(({ avgMinutes }) => avgMinutes)]) {
      if (average !== null) expect(average).toBeCloseTo(5)
    }
  })

  it('otra empresa no suma nada de esta', async () => {
    const metrics = await loadMetrics(other.members.owner.client)
    expect(metrics).toMatchObject({ openDeals: [], openDealsCount: 0, activeConversations: { current: 0 }, messagesSentToday: { current: 0 } })
    expect((await loadConversationsSeries(other.members.owner.client, 30)).every((point) => point.incoming + point.outgoing === 0)).toBe(true)
  })

  it('un rol sin permiso para ver chats o negocios recibe ceros, no las cifras de otros', async () => {
    const roles = admin.from('workspace_role_permissions')
    await must(roles.insert(['conversations.read', 'pipeline.read'].map((permission) => ({
      account_id: company.accountId, role: 'viewer', permission, allowed: false,
    }))).select('role'))
    try {
      const db = company.members.viewer.client
      const [metrics, series, donut] = await Promise.all([loadMetrics(db), loadConversationsSeries(db, 7), loadPipelineDonut(db)])
      expect(metrics).toMatchObject({ openDealsCount: 0, activeConversations: { current: 0 }, messagesSentToday: { current: 0 } })
      expect(metrics.newContactsToday.current).toBeGreaterThan(0)
      expect(series.every((point) => point.incoming + point.outgoing === 0)).toBe(true)
      expect(donut.rings).toEqual([])
    } finally {
      await admin.from('workspace_role_permissions').delete().eq('account_id', company.accountId)
    }
  })

  it('el día empieza a la hora de la empresa (D-3)', async () => {
    // Kiritimati va 19 horas por delante de Lima: casi siempre es otro día.
    const zones = ['Pacific/Kiritimati', 'America/Lima'] as const
    for (const timezone of zones) {
      await must(admin.from('accounts').update({ timezone }).eq('id', company.accountId).select('id'))
      const series = await loadConversationsSeries(company.members.agent.client, 7)
      expect(series.at(-1)!.day).toBe(new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date()))
    }
  })
})
