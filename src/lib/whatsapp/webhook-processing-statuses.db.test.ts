// Estados de entrega: nunca retroceden, se guardan si llegan antes que el
// mensaje y conservan el motivo del fallo (API-004, UPS-008).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'

import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  inboundPayload,
  inRollback,
  must,
  nowSeconds,
  provider,
  statusPayload,
  textMessage,
  type Company,
} from '@/test/db/harness'

import { processWebhook } from './webhook-processing'

let company: Company
let other: Company
let chat: Awaited<ReturnType<typeof createChat>>
let broadcastId: string
beforeAll(async () => {
  company = await createCompany('status')
  other = await createCompany('status-b')
  chat = await createChat(company)
  broadcastId = await createBroadcast(company)
})
afterAll(async () => {
  await dropCompany(company)
  await dropCompany(other)
})
beforeEach(() => provider.reset())

let seq = 0
const wamid = () => `wamid.S${Date.now()}${++seq}`

const ERROR = {
  code: 131047,
  title: 'Re-engagement message',
  message: 'Re-engagement message',
  error_data: { details: 'Pasaron más de 24 horas desde la última respuesta.' },
}

const event = (id: string, status: string) => ({
  id,
  status,
  timestamp: String(nowSeconds()),
  recipient_id: '51900000000',
  ...(status === 'failed' ? { errors: [ERROR] } : {}),
})
const deliver = (to: Company, id: string, ...statuses: string[]) =>
  processWebhook(statusPayload(to, ...statuses.map((s) => event(id, s))) as never)

async function createBroadcast(to: Company) {
  const row = await must(
    admin
      .from('broadcasts')
      .insert({
        account_id: to.accountId,
        user_id: to.ownerId,
        name: 'Campaña',
        template_name: 'promo',
        template_language: 'es',
        status: 'sending',
      })
      .select('id')
      .single(),
  )
  return row.id as string
}

const sentMessages = (...ids: string[]) =>
  must(
    admin
      .from('messages')
      .insert(
        ids.map((id) => ({
          conversation_id: chat.conversationId,
          sender_type: 'agent',
          content_text: 'Hola',
          message_id: id,
          status: 'sent',
        })),
      )
      .select('id'),
  )
const pendingRecipient = async () => {
  const row = await must(
    admin
      .from('broadcast_recipients')
      .insert({ broadcast_id: broadcastId, contact_id: chat.contactId })
      .select('id')
      .single(),
  )
  return row.id as string
}
/** Lo que escribe el asistente de campañas al terminar un lote. */
const recordSent = (recipientId: string, id: string) =>
  must(
    admin
      .from('broadcast_recipients')
      .update({
        status: 'sent',
        sent_at: new Date().toISOString(),
        whatsapp_message_id: id,
        error_message: null,
      })
      .eq('id', recipientId)
      .select('id'),
  )

const message = (id: string) =>
  must(
    admin
      .from('messages')
      .select('status, error_code, error_title, error_details')
      .eq('message_id', id)
      .single(),
  )
const recipient = (id: string) =>
  must(
    admin
      .from('broadcast_recipients')
      .select('status, error_message')
      .eq('whatsapp_message_id', id)
      .single(),
  )

const permutations = (list: string[]): string[][] =>
  list.length < 2
    ? [list]
    : list.flatMap((item, i) =>
        permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [item, ...rest]),
      )
const ORDERS = permutations(['sent', 'delivered', 'read', 'failed'])
/** Entregado o leído ya no puede fallar; un fallo anterior es definitivo. */
const finalStatus = (order: string[]) =>
  order.indexOf('failed') < Math.min(order.indexOf('delivered'), order.indexOf('read'))
    ? 'failed'
    : 'read'

describe('los 24 órdenes de los cuatro estados', () => {
  const expected = ORDERS.map((order) => `${order.join(' > ')} = ${finalStatus(order)}`)

  test('con el mensaje y el destinatario ya guardados', async () => {
    const texts = ORDERS.map(wamid)
    const campaign = ORDERS.map(wamid)
    await sentMessages(...texts)
    for (const id of campaign) await recordSent(await pendingRecipient(), id)

    for (const [i, order] of ORDERS.entries()) {
      await deliver(company, texts[i], ...order)
      await deliver(company, campaign[i], ...order)
    }

    const label = (i: number, status: string) => `${ORDERS[i].join(' > ')} = ${status}`
    const messages = await Promise.all(texts.map(message))
    expect(messages.map((row, i) => label(i, row.status))).toEqual(expected)
    const recipients = await Promise.all(campaign.map(recipient))
    expect(recipients.map((row, i) => label(i, row.status))).toEqual(expected)
  })

  test('cuando llegan antes de guardar el identificador', async () => {
    const texts = ORDERS.map(wamid)
    const campaign = ORDERS.map(wamid)
    for (const [i, order] of ORDERS.entries()) {
      await deliver(company, texts[i], ...order)
      await deliver(company, campaign[i], ...order)
    }

    await sentMessages(...texts)
    for (const id of campaign) await recordSent(await pendingRecipient(), id)

    const label = (i: number, status: string) => `${ORDERS[i].join(' > ')} = ${status}`
    const messages = await Promise.all(texts.map(message))
    expect(messages.map((row, i) => label(i, row.status))).toEqual(expected)
    const recipients = await Promise.all(campaign.map(recipient))
    expect(recipients.map((row, i) => label(i, row.status))).toEqual(expected)
  })
})

describe('motivo del fallo', () => {
  test.each(['después', 'antes'])('se conserva si el aviso llega %s de guardar el mensaje', async (when) => {
    const id = wamid()
    const inCampaign = wamid()
    const row = await pendingRecipient()
    const save = async () => {
      await sentMessages(id)
      await recordSent(row, inCampaign)
    }

    if (when === 'después') await save()
    await deliver(company, id, 'failed')
    await deliver(company, inCampaign, 'failed')
    if (when === 'antes') await save()

    expect(await message(id)).toEqual({
      status: 'failed',
      error_code: 131047,
      error_title: 'Re-engagement message',
      error_details: 'Pasaron más de 24 horas desde la última respuesta.',
    })
    expect(await recipient(inCampaign)).toEqual({
      status: 'failed',
      error_message:
        '[131047] Re-engagement message: Pasaron más de 24 horas desde la última respuesta.',
    })
  })

  test('un fallo temprano cuenta como fallo en la campaña', async () => {
    const campaign = await createBroadcast(company)
    const row = await must(
      admin
        .from('broadcast_recipients')
        .insert({ broadcast_id: campaign, contact_id: chat.contactId })
        .select('id')
        .single(),
    )
    const id = wamid()
    await deliver(company, id, 'sent', 'failed')
    await recordSent(row.id, id)

    const counts = await must(
      admin.from('broadcasts').select('sent_count, failed_count').eq('id', campaign).single(),
    )
    expect(counts).toEqual({ sent_count: 0, failed_count: 1 })
  })
})

test('el aviso y el guardado a la vez no se pierden', async () => {
  const ids = Array.from({ length: 25 }, wamid)

  await Promise.all(ids.flatMap((id) => [deliver(company, id, 'failed'), sentMessages(id)]))

  const rows = await Promise.all(ids.map(message))
  expect(rows.map((row) => row.status)).toEqual(ids.map(() => 'failed'))
})

test('los estados de una línea solo tocan mensajes y campañas de su empresa', async () => {
  const [id, inCampaign] = [wamid(), wamid()]
  await sentMessages(id)
  await recordSent(await pendingRecipient(), inCampaign)

  await deliver(other, id, 'failed')
  await deliver(other, inCampaign, 'failed')

  expect((await message(id)).status).toBe('sent')
  expect((await recipient(inCampaign)).status).toBe('sent')

  // Guardar después un identificador ajeno tampoco hereda su estado.
  const later = wamid()
  await deliver(other, later, 'failed')
  await sentMessages(later)
  expect((await message(later)).status).toBe('sent')
})

test('un estado desconocido o un mensaje del cliente se dejan como están', async () => {
  const [sent, received] = [wamid(), wamid()]
  await sentMessages(sent)
  await processWebhook(inboundPayload(company, textMessage(chat.phone, 'hola', received)) as never)

  await deliver(company, sent, 'warning')
  await deliver(company, received, 'read')

  expect((await message(sent)).status).toBe('sent')
  expect((await message(received)).status).toBe('delivered')
})

test('los estados en espera no los ve ningún miembro y caducan al día', async () => {
  const [old, recent] = [wamid(), wamid()]
  await deliver(company, old, 'delivered')
  const { error } = await company.members.owner.client.from('pending_message_statuses').select('wamid')
  expect(error?.code).toBe('42501')

  await must(
    admin
      .from('pending_message_statuses')
      .update({ received_at: new Date(Date.now() - 25 * 3600_000).toISOString() })
      .eq('wamid', old)
      .select('wamid'),
  )
  await deliver(company, recent, 'delivered')

  const kept = await must(
    admin.from('pending_message_statuses').select('wamid').in('wamid', [old, recent]),
  )
  expect(kept).toEqual([{ wamid: recent }])
})

test('las funciones de entrada solo las ejecuta el servidor', async () => {
  await inRollback(async (db, as) => {
    for (const user of [company.ownerId, null]) {
      await as(user)
      for (const call of [
        `select public.apply_message_status('${company.accountId}', 'x', 'read')`,
        `select public.record_inbound_message('${company.accountId}', '${chat.conversationId}', 'x', now(), 'text', 'x', 'x')`,
      ]) {
        await db.query('savepoint s')
        await expect(db.query(call)).rejects.toMatchObject({ code: '42501' })
        await db.query('rollback to savepoint s')
      }
    }
  })
})
