// El aviso de álbum no es un mensaje (PR-0): llegan aparte sus fotos.
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

import {
  admin, createCompany, dropCompany, inboundPayload, must, nowSeconds, provider, type Company,
} from '@/test/db/harness'

import { drainJobs } from '@/lib/jobs'

import { receiveDelivery } from './webhook-processing-intake'

let company: Company
beforeAll(async () => {
  company = await createCompany('album')
  const automation = await must(
    admin.from('automations').insert({
      account_id: company.accountId, user_id: company.ownerId, name: 'Bienvenida',
      trigger_type: 'first_inbound_message', is_active: true,
    }).select('id').single(),
  )
  await must(
    admin.from('automation_steps').insert({
      automation_id: automation.id, step_type: 'send_message', step_config: { text: 'BIENVENIDA' }, position: 0,
    }).select('id'),
  )
})
afterAll(() => dropCompany(company))
beforeEach(() => {
  provider.reset()
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

let seq = 0
/** Como la ruta: se guarda antes del 200 y se atiende después. */
async function receive(...messages: Array<Record<string, unknown>>) {
  const { accepted, work } = await receiveDelivery(inboundPayload(company, ...messages) as never)
  expect(accepted).toBe(true)
  await work()
  await drainJobs()
}
const message = (from: string, content: Record<string, unknown>) => ({
  id: `wamid.A${Date.now()}${++seq}`, from, timestamp: String(nowSeconds()), ...content,
})
const notice = (from: string, extra: Record<string, unknown> = {}) =>
  message(from, { type: 'unsupported', unsupported: { type: 'album' }, errors: [{ code: 131051 }], ...extra })
const photo = (from: string, id: string) => message(from, { type: 'image', image: { id, mime_type: 'image/jpeg' } })
const stored = (phone: string) =>
  must(
    admin.from('messages').select('content_type, media_url, conversations!inner(account_id, unread_count, contacts!inner(phone))')
      .eq('conversations.account_id', company.accountId)
      .eq('conversations.contacts.phone', phone)
      .order('created_at'),
  )

describe.each([['apagada', false, 1], ['encendida', true, 2]])('con la cola %s', (_label, queueEnabled, n) => {
  beforeAll(() =>
    must(admin.from('account_job_settings').upsert({ account_id: company.accountId, queue_enabled: queueEnabled }).select()),
  )

  test('un álbum deja sus tres fotos en el mismo chat, sin aviso y con una sola bienvenida', async () => {
    const phone = `5197${n}000001`
    await receive(notice(phone))
    expect(provider.sentTo(phone)).toEqual([])
    expect(await must(admin.from('contacts').select('id').eq('account_id', company.accountId).eq('phone', phone))).toEqual([])
    await receive(photo(phone, 'F1'), photo(phone, 'F2'), photo(phone, 'F3'))
    const rows = (await stored(phone)).filter((row) => row.content_type === 'image')
    expect(rows.map((row) => row.media_url).sort()).toEqual(['F1', 'F2', 'F3'].map((id) => `/api/whatsapp/media/${id}`))
    expect((rows[0].conversations as unknown as { unread_count: number }).unread_count).toBe(3)
    expect(provider.sentTo(phone).map((body) => body.text?.body)).toEqual(['BIENVENIDA'])
  })

  test('el origen que trae el aviso se guarda, sin crear mensaje ni responder', async () => {
    const phone = `5197${n}000002`
    const aviso = notice(phone, {
      referral: { source_type: 'ad', source_id: '120000000001', source_url: 'https://fb.me/x', headline: 'Promo' },
    })
    await receive(aviso)
    expect(await stored(phone)).toEqual([])
    expect(provider.sentTo(phone)).toEqual([])
    expect(await must(admin.from('attribution_events').select('wamid').eq('account_id', company.accountId).eq('wamid', aviso.id))).toEqual([{ wamid: aviso.id }])
    await receive(photo(phone, 'F4'))
    expect(provider.sentTo(phone).map((body) => body.text?.body)).toEqual(['BIENVENIDA'])
  })

  test('un aviso sin subtipo se sigue mostrando', async () => {
    const phone = `5197${n}000003`
    await receive(notice(phone, { unsupported: undefined }))
    expect(await stored(phone)).toHaveLength(1 + 1)
  })
})
