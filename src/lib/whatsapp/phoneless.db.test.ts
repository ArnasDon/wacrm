import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

import { engineSendTemplate } from '@/lib/automations/meta-send'
import { engineSendInteractiveButtons, engineSendMedia, engineSendText } from '@/lib/flows/meta-send'
import { resolveAudience } from '@/components/broadcasts/audience'
import { POST as apiSend } from '@/app/api/v1/messages/route'
import { POST as inboxSend } from '@/app/api/whatsapp/send/route'
import {
  admin,
  createApiKey,
  createChat,
  createCompany,
  dropCompany,
  inboundPayload,
  inRollback,
  must,
  nowSeconds,
  provider,
  type Company,
} from '@/test/db/harness'

import { encrypt } from './encryption'
import { resolveSender } from './sender-contact'
import { processWebhook } from './webhook-processing'

const session = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => session.client }))

let a: Company
let b: Company
beforeAll(async () => {
  a = await createCompany('phoneless-a')
  b = await createCompany('phoneless-b')
})
afterAll(async () => {
  await dropCompany(a)
  await dropCompany(b)
})
beforeEach(() => provider.reset())

let seq = 0
const unique = () => `${Date.now()}${String(++seq).padStart(3, '0')}`
const newUserId = () => `PE.${unique()}`
const newPhone = () => `519${unique().slice(-8)}`

interface From {
  user?: string
  phone?: string
}
const message = ({ user, phone }: From, text: string) => ({
  id: `wamid.P${unique()}`,
  timestamp: String(nowSeconds()),
  type: 'text',
  text: { body: text },
  ...(user && { from_user_id: user }),
  ...(phone && { from: phone }),
})
/** Entrega tal como la manda Meta: sin las claves que oculta. */
async function deliver(company: Company, from: From, ...messages: Array<Record<string, unknown>>) {
  const body = inboundPayload(company)
  Object.assign(body.entry[0].changes[0].value, {
    contacts: [{ profile: { name: 'Rosa' }, ...(from.user && { user_id: from.user }), ...(from.phone && { wa_id: from.phone }) }],
    messages,
  })
  await processWebhook(body as never)
}
/** Recibe un texto y devuelve el chat donde quedó. */
async function write(company: Company, from: From, text = 'hola') {
  const row = message(from, text)
  await deliver(company, from, row)
  const stored = await must(
    admin.from('messages').select('conversation_id, conversations(contact_id)').eq('message_id', row.id).single(),
  )
  return {
    conversationId: stored.conversation_id as string,
    contactId: (stored.conversations as unknown as { contact_id: string }).contact_id,
  }
}
const contact = (id: string) =>
  must(admin.from('contacts').select('phone, wa_user_id, wa_phone, continues_in_contact_id').eq('id', id).single())
const outgoing = () =>
  provider.calls.filter((call) => call.url.endsWith('/messages')).map((call) => call.body)
/** Contacto creado antes de la columna: solo lo dice su id. */
async function earlierChat(company: Company, user: string) {
  const { contactId } = resolveSender(company.accountId, message({ user }, '') as never, undefined)
  const base = { account_id: company.accountId, user_id: company.ownerId }
  await must(admin.from('contacts').insert({ ...base, id: contactId, phone: '', name: 'Rosa' }).select())
  const chat = await must(
    admin.from('conversations').insert({ ...base, contact_id: contactId }).select('id').single(),
  )
  return { contactId: contactId!, conversationId: chat.id as string }
}

describe('a quién corresponde un mensaje (UPS-006)', () => {
  test('el id queda guardado y el chat es uno solo cuando aparece el número', async () => {
    const user = newUserId()
    const phone = newPhone()
    const first = await write(a, { user })
    expect(await contact(first.contactId)).toMatchObject({ phone: '', wa_user_id: user })

    expect(await write(a, { user, phone })).toEqual(first)
    expect(await write(a, { user })).toEqual(first)
    expect(await write(a, { phone })).toEqual(first)
    expect(await contact(first.contactId)).toMatchObject({ phone, wa_user_id: user })
  })

  test('un contacto creado a mano sigue en su chat cuando la persona oculta el número', async () => {
    const user = newUserId()
    const chat = await createChat(a, newPhone())
    const known = { contactId: chat.contactId, conversationId: chat.conversationId }

    expect(await write(a, { user, phone: chat.phone })).toEqual(known)
    expect(await write(a, { user })).toEqual(known)
  })

  test('el id se aprende también de la ficha que acompaña al mensaje, si es la de ese número', async () => {
    const user = newUserId()
    const chat = await createChat(a, newPhone())
    const row = message({ phone: chat.phone }, 'hola')
    await deliver(a, { user, phone: newPhone() }, row)
    expect((await contact(chat.contactId)).wa_user_id).toBeNull()

    await deliver(a, { user, phone: chat.phone }, { ...row, id: `wamid.P${unique()}` })
    expect((await contact(chat.contactId)).wa_user_id).toBe(user)
  })

  test('un contacto anterior a la columna se reconoce y la completa', async () => {
    const user = newUserId()
    const chat = await earlierChat(a, user)

    expect(await write(a, { user })).toEqual(chat)
    expect((await contact(chat.contactId)).wa_user_id).toBe(user)
  })

  test.each([
    ['con el id guardado', (user: string) => write(a, { user })],
    ['anterior a la columna', (user: string) => earlierChat(a, user)],
  ])('dos chats de la misma persona, uno %s: se conservan y sigue el que tiene su número', async (_label, open) => {
    const user = newUserId()
    const hidden = await open(user)
    const chat = await createChat(a, newPhone())
    const known = { contactId: chat.contactId, conversationId: chat.conversationId }

    expect(await write(a, { user, phone: chat.phone })).toEqual(known)
    expect(await write(a, { user })).toEqual(known)
    expect(await contact(hidden.contactId)).toMatchObject({
      phone: '', wa_user_id: null, continues_in_contact_id: known.contactId,
    })
    expect(await contact(known.contactId)).toEqual({
      phone: chat.phone, wa_user_id: user, wa_phone: chat.phone, continues_in_contact_id: null,
    })
  })

  test('la baja de campañas acompaña a la persona a su otro chat', async () => {
    const user = newUserId()
    const hidden = await write(a, { user }, 'baja')
    const chat = await createChat(a, newPhone())
    const { client } = a.members.admin
    expect(await resolveAudience(client, { type: 'all' })).toContain(chat.contactId)

    await write(a, { user, phone: chat.phone })

    const audience = await resolveAudience(client, { type: 'all' })
    expect(audience).not.toContain(chat.contactId)
    expect(audience).not.toContain(hidden.contactId)
  })

  test('entregas simultáneas, con número y sin él, acaban en un solo chat vivo', async () => {
    const user = newUserId()
    const phone = newPhone()
    await Promise.all([{ user }, { user, phone }, { user }, { phone }].map((from) => write(a, from)))

    const last = await write(a, { user, phone })
    expect(await write(a, { user })).toEqual(last)
    expect(await write(a, { phone })).toEqual(last)
    const live = await must(
      admin.from('contacts').select('id').eq('account_id', a.accountId).eq('wa_user_id', user),
    )
    expect(live).toEqual([{ id: last.contactId }])
  })

  test('si WhatsApp le cambia el id, sigue en su chat y el aviso no se guarda como mensaje', async () => {
    const [before, after] = [newUserId(), newUserId()]
    const chat = await write(a, { user: before })
    const notice = {
      id: `wamid.P${unique()}`, timestamp: String(nowSeconds()), type: 'system',
      system: { type: 'user_changed_user_id', body: '…', user_id: after, previous_user_id: before },
    }
    await deliver(a, {}, notice)

    expect(await write(a, { user: after })).toEqual(chat)
    expect(await must(admin.from('messages').select('id').eq('message_id', notice.id))).toEqual([])
  })

  // Meta cambia el id de alguien cuando cambia de número.
  describe('si cambia de número', () => {
    const changed = (before: string, after: string, number?: string) => ({
      id: `wamid.P${unique()}`, timestamp: String(nowSeconds()), type: 'system',
      system: {
        type: 'user_changed_number', body: '…', user_id: after, previous_user_id: before,
        ...(number && { wa_id: number }),
      },
    })
    const answer = async (conversationId: string) => {
      session.client = a.members.owner.client
      provider.reset()
      const response = await inboxSend(new Request('http://x/send', {
        method: 'POST',
        body: JSON.stringify({ conversation_id: conversationId, message_type: 'text', content_text: 'hola' }),
      }))
      expect(response.status).toBe(200)
      return outgoing().map(({ to, recipient }) => to ?? recipient)
    }
    const notes = async (contactId: string) =>
      (await must(admin.from('contact_notes').select('note_text').eq('contact_id', contactId))).map((row) => row.note_text)

    test('no se le contesta al anterior, que queda en una nota', async () => {
      const [before, after, old] = [newUserId(), newUserId(), newPhone()]
      const chat = await write(a, { user: before, phone: old })
      expect(await answer(chat.conversationId)).toEqual([old])

      await deliver(a, {}, changed(before, after))
      expect(await write(a, { user: after })).toEqual(chat)
      expect(await answer(chat.conversationId)).toEqual([after])
      expect(await contact(chat.contactId)).toMatchObject({ phone: '', wa_user_id: after, wa_phone: null })
      expect(await notes(chat.contactId)).toEqual([expect.stringContaining(old)])

      // El número anterior lo estrena otra persona.
      const stranger = await write(a, { user: newUserId(), phone: old })
      expect(stranger.contactId).not.toBe(chat.contactId)
      expect(await answer(chat.conversationId)).toEqual([after])
    })

    test('el nuevo se guarda si viene en el aviso', async () => {
      const [before, after, old, number] = [newUserId(), newUserId(), newPhone(), newPhone()]
      const chat = await write(a, { user: before, phone: old })
      await deliver(a, {}, changed(before, after, number))
      expect(await contact(chat.contactId)).toMatchObject({ phone: number, wa_user_id: after, wa_phone: number })
      expect(await write(a, { user: after, phone: number })).toEqual(chat)
      expect(await answer(chat.conversationId)).toEqual([number])
    })

    test.each([['con el número', true], ['sin él', false]])(
      'si el aviso llega después de escribir, %s, vale el chat nuevo', async (_how, withNumber) => {
        const [before, after, old, number] = [newUserId(), newUserId(), newPhone(), newPhone()]
        const earlier = await write(a, { user: before, phone: old })
        const current = await write(a, { user: after, phone: number })
        const notice = changed(before, after, withNumber ? number : undefined)
        await deliver(a, {}, notice)
        await deliver(a, {}, notice)

        expect(await contact(current.contactId)).toMatchObject({
          phone: number, wa_user_id: after, wa_phone: number, continues_in_contact_id: null,
        })
        expect(await contact(earlier.contactId)).toMatchObject({
          phone: '', wa_user_id: null, continues_in_contact_id: current.contactId,
        })
        expect(await write(a, { user: after })).toEqual(current)
        expect(await answer(current.conversationId)).toEqual([number])
      })

    test('un aviso repetido o atrasado no deshace el último', async () => {
      const [first, second, third] = [newUserId(), newUserId(), newUserId()]
      const chat = await write(a, { user: first })
      await deliver(a, {}, changed(first, second))
      await deliver(a, {}, changed(second, third))
      await deliver(a, {}, changed(first, second))
      expect(await contact(chat.contactId)).toMatchObject({ wa_user_id: third })
    })
  })

  describe('un número anotado por el equipo en la ficha de quien lo oculta', () => {
    const noteDown = (contactId: string, phone: string) =>
      must(admin.from('contacts').update({ phone }).eq('id', contactId).select('id'))

    test('no desvía sus respuestas, y su dueño tiene su propio chat', async () => {
      const [user, noted] = [newUserId(), newPhone()]
      const chat = await write(a, { user })
      await noteDown(chat.contactId, noted)
      provider.reset()
      await engineSendText({ accountId: a.accountId, userId: a.ownerId, ...chat, text: 'hola' })
      expect(outgoing().map(({ to, recipient }) => [to, recipient])).toEqual([[undefined, user]])

      const owner = await write(a, { user: newUserId(), phone: noted })
      expect(owner.contactId).not.toBe(chat.contactId)
      expect(await contact(chat.contactId)).toMatchObject({ phone: '', wa_user_id: user })
      expect(await write(a, { user })).toEqual(chat)
    })

    test('si era el suyo, se confirma cuando Meta lo manda; si era otro, vale el de Meta', async () => {
      for (const right of [true, false]) {
        const [user, real] = [newUserId(), newPhone()]
        const chat = await write(a, { user })
        await noteDown(chat.contactId, right ? `+${real}` : newPhone())
        expect(await write(a, { user, phone: real })).toEqual(chat)
        const saved = await contact(chat.contactId)
        expect(saved).toMatchObject({ wa_user_id: user, wa_phone: real })
        expect(saved.phone.replace('+', '')).toBe(real)
      }
    })
  })

  test('dos personas con los mismos ocho últimos dígitos e ids distintos no comparten chat', async () => {
    const ending = unique().slice(-8)
    const [one, two] = [{ user: newUserId(), phone: `519${ending}` }, { user: `MX.${unique()}`, phone: `521${ending}` }]
    const [first, second] = [await write(a, one), await write(a, two)]
    expect(second.contactId).not.toBe(first.contactId)
    expect(await write(a, one)).toEqual(first)
    expect(await write(a, two)).toEqual(second)
  })

  test('el mismo id en dos empresas son dos contactos, y ninguno apunta al de la otra', async () => {
    const user = newUserId()
    const [one, two] = [await write(a, { user }), await write(b, { user })]
    expect(one.contactId).not.toBe(two.contactId)
    expect(await contact(one.contactId)).toMatchObject({ wa_user_id: user, continues_in_contact_id: null })

    const { error } = await admin
      .from('contacts').update({ continues_in_contact_id: two.contactId }).eq('id', one.contactId)
    expect(error?.code).toBe('23503')
  })

  test('solo el servidor pasa un id de un contacto a otro', async () => {
    const { contactId } = await write(a, { user: newUserId() })
    await inRollback(async (db, as) => {
      await as(a.members.owner.userId)
      await expect(
        db.query('select public.link_whatsapp_user($1, $2, $3)', [a.accountId, contactId, 'PE.1']),
      ).rejects.toThrow(/permission denied/)
    })
  })
})

describe('responder a quien oculta su número (UPS-006)', () => {
  let chat: { contactId: string; conversationId: string }
  let user: string
  beforeEach(async () => {
    user = newUserId()
    chat = await write(a, { user })
    provider.reset()
  })
  const addressed = () => outgoing().map(({ to, recipient, recipient_type, type }) => ({ to, recipient, recipient_type, type }))
  const toUser = (type: string) => ({ to: undefined, recipient: user, recipient_type: 'individual', type })

  test('desde la bandeja', async () => {
    session.client = a.members.agent.client
    const response = await inboxSend(new Request('http://localhost/api/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify({ conversation_id: chat.conversationId, message_type: 'text', content_text: 'Hola, Rosa' }),
    }))
    expect(response.status).toBe(200)
    expect(addressed()).toEqual([toUser('text')])
    const rows = await must(
      admin.from('messages').select('content_text, status').eq('conversation_id', chat.conversationId).eq('sender_type', 'agent'),
    )
    expect(rows).toEqual([{ content_text: 'Hola, Rosa', status: 'sent' }])
  })

  test('desde la API pública, con el id que ella misma entrega', async () => {
    const key = await createApiKey(a, ['messages:send'])
    const send = (to: string) => apiSend(new Request('http://localhost/api/v1/messages', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}` },
      body: JSON.stringify({ to, text: 'Hola' }),
    }))
    const response = await send(user)
    expect(response.status).toBe(201)
    expect((await response.json()).data).toMatchObject({
      conversation_id: chat.conversationId, contact_id: chat.contactId, contact_created: false,
    })
    expect(addressed()).toEqual([toUser('text')])
    expect((await send('no es nadie')).status).toBe(400)
  })

  test('desde los flujos y las automatizaciones', async () => {
    const target = { accountId: a.accountId, userId: a.ownerId, ...chat }
    await engineSendText({ ...target, text: 'uno' })
    await engineSendMedia({ ...target, kind: 'image', link: 'https://example.com/a.png' })
    await engineSendInteractiveButtons({ ...target, bodyText: '¿Sigues?', buttons: [{ id: 'si', title: 'Sí' }] })
    await engineSendTemplate({ ...target, templateName: 'aviso' })
    expect(addressed()).toEqual(['text', 'image', 'interactive', 'template'].map(toUser))
  })

  test('un destinatario no permitido no hace probar otras formas del id', async () => {
    provider.meta = () => Response.json({ error: { message: 'Recipient not in allowed list', code: 131030 } }, { status: 400 })
    const target = { accountId: a.accountId, userId: a.ownerId, ...chat }
    await expect(engineSendText({ ...target, text: 'uno' })).rejects.toThrow()
    expect(outgoing()).toHaveLength(1)
    expect(await contact(chat.contactId)).toMatchObject({ phone: '', wa_user_id: user })
  })

  test('con número e id se usa el número', async () => {
    const phone = newPhone()
    await write(a, { user, phone })
    provider.reset()
    await engineSendText({ accountId: a.accountId, userId: a.ownerId, ...chat, text: 'uno' })
    expect(addressed()).toEqual([{ to: phone, recipient: undefined, recipient_type: 'individual', type: 'text' }])
  })

  test('sin número ni id no se llama a Meta', async () => {
    await admin.from('contacts').update({ wa_user_id: null }).eq('id', chat.contactId)
    await expect(
      engineSendText({ accountId: a.accountId, userId: a.ownerId, ...chat, text: 'uno' }),
    ).rejects.toThrow()
    expect(outgoing()).toEqual([])
  })

  test('su permiso para recibir llamadas queda a nombre de su id', async () => {
    await deliver(a, { user }, {
      ...message({ user }, ''), text: undefined, type: 'interactive',
      interactive: { type: 'call_permission_reply', call_permission_reply: { response: 'accept', is_permanent: true } },
    })
    const grants = await must(
      admin.from('whatsapp_call_grants').select('granted').eq('account_id', a.accountId).eq('recipient', user),
    )
    expect(grants).toEqual([{ granted: true }])
  })

  test('las campañas no lo incluyen', async () => {
    expect(await resolveAudience(a.members.admin.client, { type: 'all' })).not.toContain(chat.contactId)
  })
})

describe('respuestas automáticas a quien oculta su número (UPS-006)', () => {
  const outcome = async (conversationId: string) =>
    (await must(
      admin.from('ai_reply_dispatches').select('outcome').eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(1),
    ))[0]?.outcome

  test('la IA contesta, y queda constancia cuando no hay a quién', async () => {
    await must(
      admin.from('ai_configs').insert({
        account_id: b.accountId, provider: 'openai', model: 'gpt-4o-mini', api_key: encrypt('synthetic'),
        is_active: true, auto_reply_enabled: true,
      }).select(),
    )
    const user = newUserId()
    const chat = await write(b, { user })
    expect(outgoing().map((body) => body.recipient)).toEqual([user])
    expect(await outcome(chat.conversationId)).toBe('replied')

    provider.reset()
    const unknown = await write(b, {})
    expect(provider.calls).toEqual([])
    expect(await outcome(unknown.conversationId)).toBe('cannot_reply')
    await admin.from('ai_configs').delete().eq('account_id', b.accountId)
  })

  test('un flujo arranca y avanza con sus botones', async () => {
    const flow = await must(
      admin.from('flows').insert({
        account_id: b.accountId, user_id: b.ownerId, name: 'Menú', status: 'active',
        trigger_type: 'keyword', trigger_config: { keywords: ['menu'], match_type: 'exact' }, entry_node_id: 'inicio',
      }).select('id').single(),
    )
    await must(
      admin.from('flow_nodes').insert([
        { flow_id: flow.id, node_key: 'inicio', node_type: 'start', config: { next_node_key: 'botones' } },
        {
          flow_id: flow.id, node_key: 'botones', node_type: 'send_buttons',
          config: { text: '¿Qué necesitas?', buttons: [{ reply_id: 'precio', title: 'Precio', next_node_key: 'fin' }] },
        },
        { flow_id: flow.id, node_key: 'fin', node_type: 'end', config: {} },
      ]).select(),
    )
    const user = newUserId()
    const chat = await write(b, { user }, 'menu')
    expect(outgoing()).toMatchObject([{ recipient: user, type: 'interactive' }])

    await deliver(b, { user }, {
      ...message({ user }, ''), text: undefined, type: 'interactive',
      interactive: { type: 'button_reply', button_reply: { id: 'precio', title: 'Precio' } },
    })
    const runs = await must(admin.from('flow_runs').select('status').eq('contact_id', chat.contactId))
    expect(runs).toEqual([{ status: 'completed' }])
  })
})
