// El anuncio de origen dentro del chat (087). La forma del `referral` es la de
// la documentación de Meta. Storage y la descarga van simulados.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

import { drainJobs } from '@/lib/jobs'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { encrypt } from '@/lib/whatsapp/encryption'
import { receiveDelivery } from '@/lib/whatsapp/webhook-processing-intake'
import type { Message } from '@/types'
import {
  admin, createChat, createCompany, dropCompany, inboundPayload, inRollback, must, nowSeconds, provider, textMessage,
  type Company, type Role,
} from '@/test/db/harness'

import { adsByMessage, type ConversationAd } from './conversation-ads'

const IMAGE = 'https://scontent.xx.fbcdn.net/v/t45.1/foto.jpg'
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

let a: Company
let b: Company
const files = new Map<string, { type: string; size: number }>()
const asked: string[] = []
let answer: (url: string) => Response | Promise<Response> = () => new Response(JPEG)

beforeAll(async () => {
  a = await createCompany('anuncio-a')
  b = await createCompany('anuncio-b')
  vi.spyOn(supabaseAdmin().storage, 'from').mockImplementation(
    (bucket: string) =>
      ({
        upload: async (path: string, bytes: Uint8Array, options: { contentType: string }) => {
          files.set(`${bucket}/${path}`, { type: options.contentType, size: bytes.byteLength })
          return { data: { path }, error: null }
        },
        remove: async (paths: string[]) => {
          for (const path of paths) files.delete(`${bucket}/${path}`)
          return { data: [], error: null }
        },
      }) as never,
  )
  const real = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input)
    if (!new URL(url).hostname.endsWith('fbcdn.net')) return real(input, init)
    asked.push(url)
    return answer(url)
  })
})
afterAll(async () => {
  vi.restoreAllMocks()
  await dropCompany(a)
  await dropCompany(b)
})
beforeEach(async () => {
  provider.reset()
  files.clear()
  asked.length = 0
  answer = () => new Response(JPEG)
  for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
  const ids = [a.accountId, b.accountId]
  for (const table of ['automations', 'ai_configs', 'background_jobs', 'webhook_endpoints', 'account_job_settings']) {
    await must(admin.from(table).delete().in('account_id', ids).select('account_id'))
  }
})

let seq = 0
const phone = () => `5194${String(Date.now()).slice(-4)}${String(++seq).padStart(3, '0')}`
const referral = (extra: Record<string, unknown> = {}) => ({
  source_type: 'ad', source_id: '120226305854810726', source_url: 'https://fb.me/3cr4Wqqkv',
  headline: 'Suculentas de verano', body: 'Ya están aquí', media_type: 'image', image_url: IMAGE, ctwa_clid: 'Aff-x',
  ...extra,
})
const message = (from: string, content: Record<string, unknown>) => ({
  id: `wamid.AD${Date.now()}${++seq}`, from, timestamp: String(nowSeconds()), ...content,
})
const notice = (from: string, extra: Record<string, unknown> = {}) =>
  message(from, { type: 'unsupported', unsupported: { type: 'album' }, errors: [{ code: 131051 }], ...extra })
const photo = (from: string, id: string) => message(from, { type: 'image', image: { id, mime_type: 'image/jpeg' } })

/** Como la ruta: se guarda antes del 200 y se atiende después. */
async function receive(company: Company, ...messages: Array<Record<string, unknown>>) {
  const { accepted, work } = await receiveDelivery(inboundPayload(company, ...messages) as never)
  expect(accepted).toBe(true)
  await work()
  await drainJobs()
}
const jobs = (company: Company) =>
  must(admin.from('background_jobs').select('kind, status, payload').eq('account_id', company.accountId).order('id'))
const chatOf = async (company: Company, number: string) =>
  (await must(
    admin.from('conversations').select('id, contact_id, contacts!inner(phone)').eq('account_id', company.accountId)
      .eq('contacts.phone', number).single(),
  )) as unknown as { id: string; contact_id: string }
const cards = async (conversationId: string, client = admin) =>
  (await must(client.from('conversation_ads').select('*').eq('conversation_id', conversationId).order('occurred_at'))) as ConversationAd[]
/** Lo que enseña la pantalla: por mensaje, el titular de su anuncio. */
async function shown(company: Company, number: string) {
  const { id } = await chatOf(company, number)
  const messages = (await must(
    admin.from('messages').select('*').eq('conversation_id', id).order('created_at').order('id'),
  )) as Message[]
  const ads = adsByMessage(await cards(id), messages, false)
  return messages.filter((row) => row.sender_type === 'customer').map((row) => ads.get(row.id)?.headline ?? null)
}

describe('la tarjeta', () => {
  test('cada mensaje enseña el anuncio que lo trajo', async () => {
    const number = phone()
    await receive(a, { ...textMessage(number, 'hola'), referral: referral() })
    await receive(a, textMessage(number, '¿precio?'))
    await receive(a, {
      ...textMessage(number, 'vuelvo'),
      referral: referral({ source_id: '999', headline: 'Macetas', source_type: 'post', image_url: undefined }),
    })
    const { id } = await chatOf(a, number)
    const [first, second] = await cards(id)
    expect((await shown(a, number)).sort()).toEqual(['Macetas', 'Suculentas de verano', null])
    expect(first).toMatchObject({
      reference: '120226305854810726', body: 'Ya están aquí', source_url: 'https://fb.me/3cr4Wqqkv', is_post: false, is_video: false,
      image_path: `account-${a.accountId}/ads/${first.id}`,
    })
    expect(files.get(`chat-media/${first.image_path}`)).toEqual({ type: 'image/jpeg', size: JPEG.length })
    expect(second).toMatchObject({ is_post: true, image_path: null })
  })

  test('un chat orgánico o de un enlace propio no tiene', async () => {
    const number = phone()
    await receive(a, textMessage(number, 'hola'))
    const { id, contact_id } = await chatOf(a, number)
    await must(admin.from('attribution_events').insert({
      account_id: a.accountId, contact_id, conversation_id: id, wamid: 'w-enlace', source: 'web',
      source_url: '/l/promo', raw: { tracked_link_slug: 'promo' },
    }).select('id'))
    expect(await cards(id)).toEqual([])
    expect((await jobs(a)).map((job) => job.kind)).not.toContain('attribution.image')
  })

  test('llega aunque el origen se guarde después del mensaje', async () => {
    const { contactId, conversationId, phone: number } = await createChat(a)
    const inbound = textMessage(number, 'hola')
    await receive(a, inbound)
    expect(await shown(a, number)).toEqual([null])
    await must(admin.from('attribution_events').insert({
      account_id: a.accountId, contact_id: contactId, conversation_id: conversationId, wamid: inbound.id,
      source: 'meta_ads', raw: referral(),
    }).select('id'))
    expect(await shown(a, number)).toEqual(['Suculentas de verano'])
  })

  test('un enlace que no es https no se guarda', async () => {
    const number = phone()
    await receive(a, { ...textMessage(number, 'hola'), referral: referral({ source_url: 'javascript:alert(1)' }) })
    expect((await cards((await chatOf(a, number)).id))[0]).toMatchObject({ headline: 'Suculentas de verano', source_url: null })
  })
})

describe('la copia de la imagen', () => {
  const arrive = async (extra: Record<string, unknown> = {}) => {
    const number = phone()
    await receive(a, { ...textMessage(number, 'hola'), referral: referral(extra) })
    return (await cards((await chatOf(a, number)).id))[0]
  }
  const imageJobs = async () => (await jobs(a)).filter((job) => job.kind === 'attribution.image').map((job) => job.status)

  test('de un vídeo se guarda su miniatura', async () => {
    const thumbnail = 'https://scontent.xx.fbcdn.net/v/t45.3/mini.jpg'
    const card = await arrive({
      media_type: 'video', image_url: undefined, video_url: 'https://scontent.xx.fbcdn.net/v/t45.2/v.mp4', thumbnail_url: thumbnail,
    })
    expect(card).toMatchObject({ is_video: true, image_path: expect.any(String) })
    expect(asked).toEqual([thumbnail])
  })

  test.each([
    ['ya no está', () => new Response(null, { status: 403 })],
    ['no es una imagen', () => new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', { headers: { 'content-type': 'image/png' } })],
    ['dice pesar demasiado', () => new Response(JPEG, { headers: { 'content-length': String(6 * 1024 * 1024) } })],
    ['pesa demasiado sin decirlo', () => new Response(new Blob([JPEG, new Uint8Array(5 * 1024 * 1024)]).stream())],
    ['lleva a otro sitio', () => new Response(null, { status: 302, headers: { location: 'https://otro.fbcdn.net/x.jpg' } })],
  ])('si %s, queda el título y no se insiste', async (_label, response) => {
    answer = response
    expect(await arrive()).toMatchObject({ headline: 'Suculentas de verano', image_path: null })
    expect(files.size).toBe(0)
    expect(asked).toHaveLength(1)
    expect(await imageJobs()).toEqual(['done'])
  })

  test.each(['http://scontent.xx.fbcdn.net/x.jpg', 'https://127.0.0.1/x.jpg', 'https://[::1]/x.jpg'])(
    'no se pide %s', async (image_url) => {
      expect(await arrive({ image_url })).toMatchObject({ image_path: null })
      expect(asked).toEqual([])
      expect(files.size).toBe(0)
    })

  test('un fallo pasajero se repite', async () => {
    answer = () => new Response(null, { status: 503 })
    const card = await arrive()
    expect(card.image_path).toBeNull()
    expect(await imageJobs()).toEqual(['pending'])
    answer = () => new Response(JPEG)
    await must(admin.from('background_jobs').update({ run_at: new Date(Date.now() - 1000).toISOString() })
      .eq('account_id', a.accountId).select('id'))
    await drainJobs()
    expect((await must(admin.from('conversation_ads').select('image_path').eq('id', card.id).single())).image_path).toBeTruthy()
  })

  test('al borrar el contacto o la conversación se borra', async () => {
    for (const table of ['contacts', 'conversations'] as const) {
      const card = await arrive()
      expect(files.size).toBe(1)
      const { conversation_id } = await must(admin.from('conversation_ads').select('conversation_id').eq('id', card.id).single())
      const { contact_id } = await must(admin.from('conversations').select('contact_id').eq('id', conversation_id).single())
      await must(admin.from(table).delete().eq('id', table === 'contacts' ? contact_id : conversation_id).select('id'))
      expect(await cards(conversation_id)).toEqual([])
      await drainJobs()
      expect(files.size).toBe(0)
    }
  })

  test('también si la copia se subió y no llegó a anotarse', async () => {
    const card = await arrive()
    const { conversation_id } = await must(
      admin.from('conversation_ads').update({ image_path: null }).eq('id', card.id).select('conversation_id').single(),
    )
    await must(admin.from('conversations').delete().eq('id', conversation_id).select('id'))
    await drainJobs()
    expect(files.size).toBe(0)
  })

  test('si el contacto se borra durante la descarga, no queda el archivo', async () => {
    answer = async () => {
      await must(admin.from('contacts').delete().eq('account_id', a.accountId).eq('name', 'Se va').select('id'))
      return new Response(JPEG)
    }
    const number = phone()
    const payload = inboundPayload(a, { ...textMessage(number, 'hola'), referral: referral() })
    payload.entry[0].changes[0].value = {
      ...payload.entry[0].changes[0].value, contacts: [{ wa_id: number, profile: { name: 'Se va' } }],
    } as never
    await (await receiveDelivery(payload as never)).work()
    expect(asked).toHaveLength(1)
    expect(files.size).toBe(0)
  })

  test('borrar la empresa entera sigue funcionando', async () => {
    const other = await createCompany('anuncio-entera')
    await receive(other, { ...textMessage(phone(), 'hola'), referral: referral() })
    expect((await admin.from('accounts').delete().eq('id', other.accountId)).error).toBeNull()
    await dropCompany(other)
  })
})

describe.each([['apagada', false], ['encendida', true]])('un álbum con la cola %s', (_label, queue_enabled) => {
  const setup = async () => {
    await must(admin.from('account_job_settings').upsert({ account_id: a.accountId, queue_enabled }).select())
    for (const [trigger_type, text] of [['new_contact_created', 'CONTACTO NUEVO'], ['first_inbound_message', 'BIENVENIDA']]) {
      const { id } = await must(admin.from('automations').insert({
        account_id: a.accountId, user_id: a.ownerId, name: text, trigger_type, is_active: true,
      }).select('id').single())
      await must(admin.from('automation_steps').insert({
        automation_id: id, step_type: 'send_message', step_config: { text }, position: 0,
      }).select('id'))
    }
  }
  const sent = (number: string) => provider.sentTo(number).map((body) => body.text?.body).sort()

  test('la tarjeta va en la primera foto y el contacto sigue siendo nuevo, una vez', async () => {
    await setup()
    const number = phone()
    await receive(a, notice(number, { referral: referral() }))
    expect(sent(number)).toEqual([])
    await receive(a, photo(number, 'F1'))
    await receive(a, photo(number, 'F2'), photo(number, 'F3'))
    // Con la misma hora, en pantalla va primero la de menor id.
    expect(await shown(a, number)).toEqual(['Suculentas de verano', null, null])
    expect(sent(number)).toEqual(['BIENVENIDA', 'CONTACTO NUEVO'])
  })

  test('todo en la misma entrega', async () => {
    await setup()
    const number = phone()
    await receive(a, notice(number, { referral: referral() }), photo(number, 'F1'), photo(number, 'F2'))
    expect(await shown(a, number)).toEqual(['Suculentas de verano', null])
    expect(sent(number)).toEqual(['BIENVENIDA', 'CONTACTO NUEVO'])
  })

  test('un contacto que ya estaba no pasa por nuevo', async () => {
    await setup()
    const { phone: number } = await createChat(a)
    await receive(a, notice(number, { referral: referral() }))
    await receive(a, photo(number, 'F1'))
    expect(await shown(a, number)).toEqual(['Suculentas de verano'])
    expect(sent(number)).toEqual(['BIENVENIDA'])
  })

  test('si después se borra el chat, al volver a escribir ya no es un contacto nuevo', async () => {
    await setup()
    const number = phone()
    await receive(a, notice(number, { referral: referral() }), photo(number, 'F1'))
    await must(admin.from('conversations').delete().eq('id', (await chatOf(a, number)).id).select('id'))
    provider.reset()
    await receive(a, textMessage(number, 'hola otra vez'))
    expect(sent(number)).toEqual(['BIENVENIDA'])
  })

  test('un aviso cuyo origen no dice nada no crea contacto', async () => {
    await setup()
    const number = phone()
    await receive(a, notice(number, { referral: { source_url: 'https://fb.me/x' } }))
    expect(await must(admin.from('contacts').select('id').eq('account_id', a.accountId).eq('phone', number))).toEqual([])
    await receive(a, photo(number, 'F1'))
    expect(sent(number)).toEqual(['BIENVENIDA', 'CONTACTO NUEVO'])
  })
})

describe('si no se puede guardar el origen del aviso, con la cola encendida', () => {
  const now = () =>
    must(admin.from('background_jobs').update({ run_at: new Date(0).toISOString() })
      .eq('account_id', a.accountId).eq('status', 'pending').select('id'))
  const failing = async (times: number) => {
    await must(admin.from('account_job_settings').upsert({ account_id: a.accountId, queue_enabled: true }).select())
    const number = phone()
    let failures = times
    provider.dbFail = (url, init) =>
      url.includes('/attribution_events') && init?.method === 'POST' && failures-- > 0
    await receive(a, notice(number, { referral: referral() }), photo(number, 'F1'))
    for (let i = 0; i < 3; i++) {
      await now()
      await drainJobs()
    }
    return number
  }

  test('un fallo pasajero no pierde el anuncio', async () => {
    expect(await shown(a, await failing(1))).toEqual(['Suculentas de verano'])
  })

  test('uno que dura no retiene las fotos', async () => {
    expect(await shown(a, await failing(Infinity))).toEqual([null])
  })
})

describe('quién lo ve', () => {
  const withoutPermission = async (role: Role, permission: string, run: () => Promise<void>) => {
    await must(admin.from('workspace_role_permissions')
      .insert({ account_id: a.accountId, role, permission, allowed: false }).select('permission'))
    try {
      await run()
    } finally {
      await must(admin.from('workspace_role_permissions').delete().eq('account_id', a.accountId).select('permission'))
    }
  }

  test('quien lee el chat, aunque no pueda leer contactos; nunca otra empresa', async () => {
    const number = phone()
    await receive(a, { ...textMessage(number, 'hola'), referral: referral() })
    const { id } = await chatOf(a, number)
    const { agent, viewer } = a.members
    expect(await cards(id, viewer.client)).toHaveLength(1)
    await withoutPermission('agent', 'contacts.read', async () => {
      expect(await must(agent.client.from('attribution_events').select('id').eq('conversation_id', id))).toEqual([])
      const [card] = await cards(id, agent.client)
      expect(card.headline).toBe('Suculentas de verano')
      expect(Object.keys(card)).not.toEqual(expect.arrayContaining(['raw']))
    })
    await withoutPermission('agent', 'conversations.read', async () => {
      expect(await cards(id, agent.client)).toEqual([])
    })
    for (const member of Object.values(b.members)) expect(await cards(id, member.client)).toEqual([])
  })

  test('ni los webhooks ni la IA lo reciben', async () => {
    await must(admin.from('account_job_settings').upsert({ account_id: a.accountId, queue_enabled: true }).select())
    await must(admin.from('webhook_endpoints').insert({
      account_id: a.accountId, url: 'https://127.0.0.1/hook', secret: encrypt('x'),
      events: ['message.received', 'conversation.created'],
    }).select('id'))
    await must(admin.from('ai_configs').insert({
      account_id: a.accountId, provider: 'openai', model: 'm', api_key: encrypt('x'), is_active: true, auto_reply_enabled: true,
    }).select('account_id'))
    const number = phone()
    await receive(a, { ...textMessage(number, 'hola'), referral: referral() })
    const deliveries = (await jobs(a)).filter((job) => job.kind === 'webhook.deliver')
    expect(deliveries).toHaveLength(2)
    const prompts = provider.calls.filter((call) => call.url.includes('openai'))
    expect(prompts.length).toBeGreaterThan(0)
    const out = JSON.stringify([deliveries, provider.calls])
    for (const secret of ['Suculentas', 'Ya están aquí', '120226305854810726', 'fb.me', 'fbcdn']) expect(out).not.toContain(secret)
  })
})

test('lo ya guardado tiene su tarjeta, sin pedir imágenes, y la 087 se puede repetir', async () => {
  const { contactId, conversationId, phone: number } = await createChat(a)
  await receive(a, textMessage(number, 'hola', 'wamid.viejo'))
  const sql = readFileSync('supabase/migrations/087_conversation_ads.sql', 'utf8')
  const rows = await inRollback(async (db) => {
    await db.query('ALTER TABLE public.attribution_events DISABLE TRIGGER attribution_event_ad')
    for (const [wamid, raw] of [
      ['wamid.viejo', referral()], ['wamid.album', referral({ headline: 'Álbum' })], ['wamid.enlace', { tracked_link_slug: 'x' }],
    ]) {
      await db.query(
        "INSERT INTO attribution_events (account_id, contact_id, conversation_id, wamid, source, raw) VALUES ($1, $2, $3, $4, 'meta_ads', $5)",
        [a.accountId, contactId, conversationId, wamid, raw],
      )
    }
    await db.query(sql)
    await db.query(sql)
    const found = await db.query('SELECT wamid, album, image_path FROM conversation_ads WHERE conversation_id = $1 ORDER BY wamid', [conversationId])
    const pending = await db.query("SELECT 1 FROM background_jobs WHERE account_id = $1 AND kind = 'attribution.image'", [a.accountId])
    return { found: found.rows, pending: pending.rowCount }
  })
  expect(rows).toEqual({
    found: [
      { wamid: 'wamid.album', album: true, image_path: null },
      { wamid: 'wamid.viejo', album: false, image_path: null },
    ],
    pending: 0,
  })
})
