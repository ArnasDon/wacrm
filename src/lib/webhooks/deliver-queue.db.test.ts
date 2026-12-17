// Webhooks salientes por la cola (API-007). Solo se simula el receptor.
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

import { drainJobs } from '@/lib/jobs'
import { encrypt } from '@/lib/whatsapp/encryption'
import { admin, createCompany, dropCompany, inRollback, must, type Company } from '@/test/db/harness'

const received: Array<{ url: string; body: string; headers: Record<string, string> }> = []
let answer: (url: string) => number = () => 200
vi.mock('./ssrf', () => ({ isDeliverableUrl: async () => true }))
vi.mock('./pinned-fetch', () => ({
  pinnedFetch: async (url: string, init: { body: string; headers: Record<string, string> }) => {
    received.push({ url, ...init })
    return new Response(null, { status: answer(url) })
  },
}))

import { DELIVERY_JOB, dispatchWebhookEvent } from './deliver'

let company: Company
beforeAll(async () => {
  company = await createCompany('outgoing')
})
afterAll(() => dropCompany(company))
beforeEach(async () => {
  received.length = 0
  answer = () => 200
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
  for (const table of ['background_jobs', 'webhook_endpoints', 'notifications']) {
    await must(admin.from(table).delete().eq('account_id', company.accountId).select('id'))
  }
})

const endpoint = async (host = 'crm.example.com') => {
  const row = await must(
    admin
      .from('webhook_endpoints')
      .insert({
        account_id: company.accountId,
        url: `https://${host}/hook?clave=1`,
        secret: encrypt('whsec_x'),
        events: ['message.received'],
      })
      .select('id')
      .single(),
  )
  return row.id as string
}
const state = (id: string) => must(admin.from('webhook_endpoints').select('*').eq('id', id).single())
const age = (id: string, hours: number) =>
  must(
    admin
      .from('webhook_endpoints')
      .update({ failing_since: new Date(Date.now() - hours * 3600_000).toISOString() })
      .eq('id', id)
      .select('id'),
  )
const send = (key: string) =>
  dispatchWebhookEvent(admin, company.accountId, 'message.received', { n: key }, { key })
const drain = () => drainJobs({ kinds: [DELIVERY_JOB] })
const makeDue = () =>
  admin
    .from('background_jobs')
    .update({ run_at: new Date(Date.now() - 1000).toISOString() })
    .eq('account_id', company.accountId)
    .eq('status', 'pending')
const notices = () =>
  must(admin.from('notifications').select('user_id, type, title, body').eq('account_id', company.accountId).order('created_at'))

test('un receptor que se recupera recibe el evento con el mismo id y una firma del momento', async () => {
  const id = await endpoint()
  answer = () => 503
  await send('m1')
  expect(await drain()).toMatchObject({ processed: 0, failed: 0, retried: 1 })
  answer = () => 200
  await makeDue()
  expect(await drain()).toMatchObject({ processed: 1 })

  expect(received).toHaveLength(2)
  expect(received[1].body).toBe(received[0].body)
  expect(JSON.parse(received[0].body)).toMatchObject({ event: 'message.received', data: { n: 'm1' } })
  const signedAt = Number(/t=(\d+)/.exec(received[1].headers['X-Wacrm-Signature'])![1])
  expect(Math.abs(signedAt - Date.now() / 1000)).toBeLessThan(5)
  expect(await state(id)).toMatchObject({ failure_count: 0, is_active: true, failing_since: null })
})

test('un receptor caído no impide ni repite la entrega a otro', async () => {
  await endpoint('caido.example.com')
  await endpoint('sano.example.com')
  answer = (url) => (url.includes('caido') ? 500 : 200)
  await send('m1')
  await send('m1')
  await drain()
  await makeDue()
  await drain()
  expect(received.filter((r) => r.url.includes('sano'))).toHaveLength(1)
  expect(received.filter((r) => r.url.includes('caido'))).toHaveLength(2)
})

describe('desactivación', () => {
  test('quince fallos en un minuto no desactivan ni avisan', async () => {
    const id = await endpoint()
    answer = () => 500
    for (let i = 0; i < 16; i++) await send(`m${i}`)
    await drain()
    expect(await state(id)).toMatchObject({ failure_count: 16, is_active: true })
    expect(await notices()).toEqual([])
  })

  test('avisa una vez a los administradores, y solo desactiva tras un día', async () => {
    const id = await endpoint()
    answer = () => 500
    for (let i = 0; i < 15; i++) await send(`m${i}`)
    await drain()

    await age(id, 1)
    await send('a')
    await send('b')
    await drain()
    const managers = [company.members.owner.userId, company.members.admin.userId].sort()
    const warned = await notices()
    expect(warned.map((n) => n.user_id).sort()).toEqual(managers)
    expect(warned[0]).toMatchObject({ type: 'webhook_failing', title: 'Un webhook no responde' })
    expect(warned[0].body).toContain('crm.example.com')
    expect(warned[0].body).not.toContain('clave')
    expect(await state(id)).toMatchObject({ is_active: true })

    await age(id, 25)
    await send('c')
    await drain()
    expect(await state(id)).toMatchObject({ is_active: false })
    expect((await notices()).slice(2).map((n) => n.title)).toEqual(['Webhook desactivado', 'Webhook desactivado'])

    // Lo que quedaba por entregar ya no se intenta.
    received.length = 0
    await makeDue()
    await drain()
    expect(received).toEqual([])
  })

  test('nunca desactiva sin haber avisado antes', async () => {
    const id = await endpoint()
    await must(
      admin
        .from('webhook_endpoints')
        .update({ failure_count: 40, failing_since: new Date(Date.now() - 48 * 3600_000).toISOString() })
        .eq('id', id)
        .select('id'),
    )
    answer = () => 500
    await send('m')
    await drain()
    expect(await state(id)).toMatchObject({ is_active: true })
    expect(await notices()).toHaveLength(2)
  })

  test('al reactivarlo empieza otra racha', async () => {
    const id = await endpoint()
    await must(
      admin
        .from('webhook_endpoints')
        .update({
          failure_count: 0,
          failing_since: new Date(Date.now() - 48 * 3600_000).toISOString(),
          warned_at: new Date(Date.now() - 47 * 3600_000).toISOString(),
        })
        .eq('id', id)
        .select('id'),
    )
    answer = () => 500
    for (let i = 0; i < 16; i++) await send(`m${i}`)
    await drain()
    expect(await state(id)).toMatchObject({ is_active: true })
  })
})

test('un miembro no puede anotar entregas', async () => {
  const id = await endpoint()
  await inRollback(async (db, as) => {
    await as(company.members.admin.userId)
    await expect(
      db.query('select public.record_webhook_result($1, $2, false)', [company.accountId, id]),
    ).rejects.toMatchObject({ code: '42501' })
  })
})
