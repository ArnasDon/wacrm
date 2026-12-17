// El mensaje entrante después de la autorización (TEST-001, BIZ-012, DB-005).
import { Client } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

import { wamidRef } from '@/lib/observability/redact'
import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  inboundPayload,
  must,
  provider,
  textMessage,
  type Company,
} from '@/test/db/harness'

import { processWebhook } from './webhook-processing'

let company: Company
beforeAll(async () => {
  company = await createCompany('entry')
})
afterAll(() => dropCompany(company))
beforeEach(async () => {
  provider.reset()
  await admin.from('automations').delete().eq('account_id', company.accountId)
})

let seq = 0
const wamid = () => `wamid.N${Date.now()}${++seq}`
const phone = () => `5196${String(Date.now()).slice(-4)}${String(++seq).padStart(3, '0')}`
const receive = (...messages: Array<Record<string, unknown>>) =>
  processWebhook(inboundPayload(company, ...messages) as never)

async function automation(triggerType: string, text: string) {
  const row = await must(
    admin
      .from('automations')
      .insert({
        account_id: company.accountId,
        user_id: company.ownerId,
        name: text,
        trigger_type: triggerType,
        is_active: true,
      })
      .select('id')
      .single(),
  )
  await must(
    admin
      .from('automation_steps')
      .insert({ automation_id: row.id, step_type: 'send_message', step_config: { text }, position: 0 })
      .select(),
  )
}
const sentTo = (number: string) => provider.sentTo(number).map((body) => body.text?.body)
const chats = (number: string) =>
  must(
    admin
      .from('conversations')
      .select('id, status, unread_count, last_message_text, first_inbound_at, snoozed_until, contacts!inner(name, phone), messages(message_id)')
      .eq('account_id', company.accountId)
      .eq('contacts.phone', number),
  )

test('un cliente nuevo abre un chat con su nombre, su mensaje y un aviso', async () => {
  const [number, id] = [phone(), wamid()]
  await receive(textMessage(number, 'Hola, ¿tienen stock?', id))

  expect(await chats(number)).toMatchObject([
    {
      status: 'open',
      unread_count: 1,
      last_message_text: 'Hola, ¿tienen stock?',
      contacts: { name: 'Cliente sintético', phone: number },
      messages: [{ message_id: id }],
    },
  ])
})

test('una entrega repetida, seguida o a la vez, se atiende una sola vez', async () => {
  await automation('new_message_received', 'Recibido')
  const number = phone()
  const message = textMessage(number, 'hola', wamid())

  await Promise.all([receive(message), receive(message), receive(message)])
  await receive(message)

  const [chat] = await chats(number)
  expect(chat).toMatchObject({ unread_count: 1 })
  expect(chat.messages.filter((m) => m.message_id === message.id)).toHaveLength(1)
  expect(sentTo(number)).toEqual(['Recibido'])
})

describe('bienvenida del primer mensaje', () => {
  test('dos primeros mensajes simultáneos reciben una', async () => {
    await automation('first_inbound_message', 'Bienvenida')
    const numbers = Array.from({ length: 5 }, phone)

    for (const number of numbers) {
      await Promise.all([
        receive(textMessage(number, 'hola', wamid())),
        receive(textMessage(number, 'info', wamid())),
      ])
    }

    expect(numbers.map(sentTo)).toEqual(numbers.map(() => ['Bienvenida']))
  })

  test('quien ya había escrito antes de existir la marca no la recibe', async () => {
    await automation('first_inbound_message', 'Bienvenida')
    const chat = await createChat(company)
    const before = new Date(Date.now() - 86_400_000).toISOString()
    await must(
      admin
        .from('messages')
        .insert({
          conversation_id: chat.conversationId,
          sender_type: 'customer',
          content_text: 'hola',
          message_id: wamid(),
          created_at: before,
        })
        .select('id'),
    )

    await receive(textMessage(chat.phone, 'otra vez', wamid()))

    expect(sentTo(chat.phone)).toEqual([])
    const [row] = await chats(chat.phone)
    expect(new Date(row.first_inbound_at).toISOString()).toBe(before)
  })

  test('un contacto creado por el equipo la recibe al escribir por primera vez', async () => {
    await automation('first_inbound_message', 'Bienvenida')
    const chat = await createChat(company)

    await receive(textMessage(chat.phone, 'hola', wamid()))
    await receive(textMessage(chat.phone, 'sigo aquí', wamid()))

    expect(sentTo(chat.phone)).toEqual(['Bienvenida'])
  })
})

test('guardar el mensaje y actualizar el chat ocurre a la vez o no ocurre', async () => {
  const chat = await createChat(company)
  await must(
    admin
      .from('conversations')
      .update({ status: 'pending', snoozed_until: new Date(Date.now() + 3600_000).toISOString() })
      .eq('id', chat.conversationId)
      .select('id'),
  )
  // El segundo paso, por separado, no llega a la base.
  provider.dbFail = (url, init) => url.includes('/conversations') && init?.method === 'PATCH'

  await receive(textMessage(chat.phone, '¿siguen ahí?', wamid()))

  const [row] = await chats(chat.phone)
  expect(row.messages).toHaveLength(1)
  expect(row).toMatchObject({
    status: 'open',
    snoozed_until: null,
    last_message_text: '¿siguen ahí?',
  })
})

test('un mensaje que la base rechaza no deja en los registros su teléfono, nombre ni texto', async () => {
  const [number, id] = [phone(), wamid()]
  const logs = (['error', 'warn', 'info', 'log'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  )
  const db = new Client({ connectionString: process.env.TEST_DB_URL })
  await db.connect()
  try {
    // Una restricción incumplida devuelve la fila entera en `details`.
    await db.query(
      "alter table messages add constraint test_reject check (content_text <> 'texto privado') not valid",
    )
    await receive(textMessage(number, 'texto privado', id))
    await receive({ ...textMessage(number, 'texto privado', wamid()), timestamp: 'ayer' })
  } finally {
    await db.query('alter table messages drop constraint if exists test_reject')
    await db.end()
  }

  const output = JSON.stringify(logs.flatMap((spy) => spy.mock.calls))
  vi.restoreAllMocks()
  expect(output).toContain(wamidRef(id))
  expect(output).toContain('23514')
  for (const secret of [number, 'texto privado', 'Cliente sintético']) {
    expect(output).not.toContain(secret)
  }
})

// Los mensajes que no llegan a la IA también dejan constancia (OBS-001).
test.each([
  ['un botón', { type: 'button', button: { text: 'Sí', payload: 'SI' } }, 'button_reply'],
  ['un audio', { type: 'audio', audio: { id: 'A1', mime_type: 'audio/ogg' } }, 'unsupported_type'],
])('%s deja escrito por qué no contestó la IA', async (_label, content, outcome) => {
  const id = wamid()
  await receive({ id, from: phone(), timestamp: String(Math.floor(Date.now() / 1000)), ...content })
  const rows = await must(admin.from('ai_reply_dispatches').select('outcome').eq('source_id', id))
  expect(rows).toEqual([{ outcome }])
})
