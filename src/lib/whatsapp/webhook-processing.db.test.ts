import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'

import { conversationPages } from '@/lib/inbox/load-conversations'
import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  inboundPayload,
  must,
  nowSeconds,
  provider,
  textMessage,
  type Company,
} from '@/test/db/harness'

import { encrypt } from './encryption'
import { processWebhook } from './webhook-processing'

let company: Company
beforeAll(async () => {
  company = await createCompany('inbound')
})
afterAll(() => dropCompany(company))
beforeEach(async () => {
  provider.reset()
  await admin.from('automations').delete().eq('account_id', company.accountId)
})

let seq = 0
const wamid = () => `wamid.E${Date.now()}${++seq}`
const phone = () => `5197${String(Date.now()).slice(-4)}${String(++seq).padStart(3, '0')}`

const receive = (...messages: Array<Record<string, unknown>>) =>
  processWebhook(inboundPayload(company, ...messages) as never)

/** Entrega con el bloque `contacts` tal como lo manda Meta. */
const deliver = (contacts: unknown[], messages: unknown[]) => {
  const body = inboundPayload(company)
  Object.assign(body.entry[0].changes[0].value, { contacts, messages })
  return processWebhook(body as never)
}

const stored = (id: string) =>
  must(
    admin
      .from('messages')
      .select(
        'content_type, content_text, media_url, interactive_reply_id, conversation_id, conversations(contact_id, last_message_text, unread_count, contacts(id, name, phone))',
      )
      .eq('message_id', id)
      .single(),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ) as Promise<any>

async function automation(triggerType: string, text: string, config = {}) {
  const row = await must(
    admin
      .from('automations')
      .insert({
        account_id: company.accountId,
        user_id: company.ownerId,
        name: text,
        trigger_type: triggerType,
        trigger_config: config,
        is_active: true,
      })
      .select('id')
      .single(),
  )
  await must(
    admin
      .from('automation_steps')
      .insert({
        automation_id: row.id,
        step_type: 'send_message',
        step_config: { text },
        position: 0,
      })
      .select(),
  )
  return row.id as string
}

describe('respuesta a un botón de plantilla', () => {
  const button = (from: string, id: string, value: Record<string, string>) => ({
    id,
    from,
    timestamp: String(nowSeconds()),
    type: 'button',
    button: value,
  })

  test('muestra el texto del botón y activa la automatización por su payload', async () => {
    await automation('interactive_reply', 'Te apuntamos', { reply_ids: ['ACEPTA'] })
    const from = phone()
    const id = wamid()

    await receive(button(from, id, { text: 'Sí, quiero', payload: 'ACEPTA' }))

    const row = await stored(id)
    expect(row).toMatchObject({
      content_type: 'interactive',
      content_text: 'Sí, quiero',
      interactive_reply_id: 'ACEPTA',
    })
    expect(provider.sentTo(from).map((b) => b.text?.body)).toEqual(['Te apuntamos'])
  })

  test('sin payload usa el propio texto como identificador', async () => {
    const id = wamid()
    await receive(button(phone(), id, { text: 'Más tarde' }))

    expect(await stored(id)).toMatchObject({
      content_text: 'Más tarde',
      interactive_reply_id: 'Más tarde',
      conversations: { last_message_text: 'Más tarde' },
    })
  })
})

describe('nombre del contacto', () => {
  test('el nombre puesto por el equipo no lo cambia el perfil de WhatsApp', async () => {
    const chat = await createChat(company)
    await admin.from('contacts').update({ name: 'Ana (mayorista)' }).eq('id', chat.contactId)

    await receive(textMessage(chat.phone, 'hola'))

    const contact = await must(
      admin.from('contacts').select('name').eq('id', chat.contactId).single(),
    )
    expect(contact.name).toBe('Ana (mayorista)')
  })

  test.each([
    ['vacío', () => null],
    ['igual al teléfono', (p: string) => `+${p.slice(0, 2)} ${p.slice(2)}`],
  ])('un nombre %s se completa con el del perfil', async (_label, name) => {
    const chat = await createChat(company)
    await admin.from('contacts').update({ name: name(chat.phone) }).eq('id', chat.contactId)

    await receive(textMessage(chat.phone, 'hola'))

    const contact = await must(
      admin.from('contacts').select('name').eq('id', chat.contactId).single(),
    )
    expect(contact.name).toBe('Cliente sintético')
  })
})

test.each(['audio', 'video', 'sticker', 'image', 'document'])(
  'un %s conserva su referencia aunque Meta no responda',
  async (type) => {
    provider.meta = () => Response.json({ error: { message: 'caído' } }, { status: 503 })
    const id = wamid()

    await receive({
      id,
      from: phone(),
      timestamp: String(nowSeconds()),
      type,
      [type]: { id: 'MEDIA123', mime_type: 'application/octet-stream' },
    })

    expect((await stored(id)).media_url).toBe('/api/whatsapp/media/MEDIA123')
  },
)

describe('automatizaciones en curso', () => {
  const slowMeta = (ms: number) => {
    let finished = 0
    provider.meta = async () => {
      await new Promise((resolve) => setTimeout(resolve, ms))
      finished += 1
      return undefined
    }
    return () => finished
  }

  test('el proceso no termina antes que ellas', async () => {
    const id = await automation('new_message_received', 'Bienvenida')
    const finished = slowMeta(600)

    await receive(textMessage(phone(), 'hola'))

    expect(finished()).toBe(1)
    const [log] = await must(
      admin.from('automation_logs').select('steps_executed').eq('automation_id', id),
    )
    expect(log.steps_executed).toHaveLength(1)
  })

  test('una lenta no retrasa el siguiente mensaje de la entrega', async () => {
    await automation('new_message_received', 'Bienvenida')
    const finished = slowMeta(2000)
    const second = wamid()
    let finishedWhenStored = -1
    provider.dbFail = (url, init) => {
      if (url.includes('/messages') && init?.method === 'POST' && String(init.body).includes(second)) {
        finishedWhenStored = finished()
      }
      return false
    }

    await receive(textMessage(phone(), 'uno'), textMessage(phone(), 'dos', second))

    expect(finishedWhenStored).toBe(0)
  })
})

describe('remitente sin teléfono', () => {
  const anonymous = (id: string, body: string, userId?: string) => ({
    id,
    timestamp: String(nowSeconds()),
    type: 'text',
    text: { body },
    ...(userId ? { from_user_id: userId } : {}),
  })
  const profile = (userId: string, name?: string, username?: string) => ({
    user_id: userId,
    profile: { name, username },
  })
  const userId = () => `PE.${Date.now()}${++seq}`

  test('su mensaje queda en la bandeja y los siguientes van al mismo chat', async () => {
    const user = userId()
    const [first, second] = [wamid(), wamid()]
    await deliver([profile(user, 'Rosa')], [anonymous(first, 'hola', user)])
    await deliver([profile(user, 'Rosa')], [anonymous(second, '¿siguen ahí?', user)])

    const a = await stored(first)
    const b = await stored(second)
    expect(b.conversation_id).toBe(a.conversation_id)
    expect(b.conversations).toMatchObject({
      last_message_text: '¿siguen ahí?',
      unread_count: 2,
      contacts: { name: 'Rosa', phone: '' },
    })
    // La lista de la bandeja y el chat, con la sesión de un agente.
    const { client } = company.members.agent
    const [page] = await Array.fromAsync(
      conversationPages(client, new AbortController().signal),
    )
    expect(page.find((c) => c.id === a.conversation_id)?.contact?.name).toBe('Rosa')
    const chat = await must(
      client.from('messages').select('content_text').eq('conversation_id', a.conversation_id),
    )
    expect(chat.map((m) => m.content_text).sort()).toEqual(['hola', '¿siguen ahí?'])
  })

  test('dos entregas simultáneas crean un solo contacto', async () => {
    const user = userId()
    const ids = [wamid(), wamid(), wamid()]
    await Promise.all(
      ids.map((id) => deliver([profile(user, 'Rosa')], [anonymous(id, id, user)])),
    )

    const rows = await Promise.all(ids.map(stored))
    expect(new Set(rows.map((r) => r.conversation_id)).size).toBe(1)
  })

  test('cuando llega su teléfono se completa el mismo contacto', async () => {
    const user = userId()
    const number = phone()
    const [first, second] = [wamid(), wamid()]
    await deliver([profile(user, undefined, 'rosa.pe')], [anonymous(first, 'hola', user)])
    expect((await stored(first)).conversations.contacts.name).toBe('@rosa.pe')

    await deliver(
      [{ ...profile(user, 'Rosa'), wa_id: number }],
      [{ ...anonymous(second, 'mi número', user), from: number }],
    )

    const row = await stored(second)
    expect(row.conversation_id).toBe((await stored(first)).conversation_id)
    expect(row.conversations.contacts).toMatchObject({ name: 'Rosa', phone: number })
  })

  test('si ya escribió con su número, sigue en su chat cuando Meta lo oculta', async () => {
    const user = userId()
    const number = phone()
    const [first, second] = [wamid(), wamid()]
    await deliver(
      [{ ...profile(user, 'Rosa'), wa_id: number }],
      [{ ...anonymous(first, 'hola', user), from: number }],
    )
    await deliver([profile(user, 'Rosa')], [anonymous(second, 'otra vez', user)])

    expect((await stored(second)).conversation_id).toBe(
      (await stored(first)).conversation_id,
    )
  })

  test('otro número con el mismo identificador es otro contacto', async () => {
    const user = userId()
    const ids = [wamid(), wamid()]
    const numbers = ['51911110001', '51922220002']
    for (const i of [0, 1]) {
      await deliver(
        [{ ...profile(user, 'Rosa'), wa_id: numbers[i] }],
        [{ ...anonymous(ids[i], 'hola', user), from: numbers[i] }],
      )
    }

    const rows = await Promise.all(ids.map(stored))
    expect(rows.map((r) => r.conversations.contacts.phone)).toEqual(numbers)
  })

  test('en una entrega mixta no toma la identidad de otro cliente', async () => {
    const user = userId()
    const number = phone()
    const [known, hidden] = [wamid(), wamid()]
    await deliver(
      [{ wa_id: number, profile: { name: 'Bruno' } }],
      [textMessage(number, 'soy Bruno', known), anonymous(hidden, 'soy otra', user)],
    )

    const a = await stored(known)
    const b = await stored(hidden)
    expect(b.conversation_id).not.toBe(a.conversation_id)
    expect(b.conversations.contacts).toMatchObject({ name: user, phone: '' })
  })

  test('sin ningún identificador también se guarda, cada mensaje en su chat', async () => {
    const [first, second] = [wamid(), wamid()]
    await deliver([], [anonymous(first, 'uno'), anonymous(second, 'dos')])
    await deliver([], [anonymous(first, 'uno')]) // reintento de Meta

    const a = await stored(first)
    expect(a.content_text).toBe('uno')
    expect(a.conversations.contacts).toMatchObject({ name: 'WhatsApp', phone: '' })
    expect((await stored(second)).conversation_id).not.toBe(a.conversation_id)
  })

  test('la IA no redacta una respuesta que no se podría enviar', async () => {
    await must(
      admin
        .from('ai_configs')
        .insert({
          account_id: company.accountId,
          provider: 'openai',
          model: 'gpt-4o-mini',
          api_key: encrypt('synthetic'),
          is_active: true,
          auto_reply_enabled: true,
        })
        .select(),
    )
    const number = phone()
    await receive(textMessage(number, 'hola'))
    expect(provider.sentTo(number)).toHaveLength(1) // control: la IA contesta

    provider.reset()
    const user = userId()
    const id = wamid()
    await deliver([profile(user, 'Rosa')], [anonymous(id, 'hola', user)])

    expect(provider.calls).toEqual([])
    const { conversation_id } = await stored(id)
    const chat = await must(
      admin.from('conversations').select('ai_pause_reason').eq('id', conversation_id).single(),
    )
    expect(chat.ai_pause_reason).toBeNull()
  })
})
