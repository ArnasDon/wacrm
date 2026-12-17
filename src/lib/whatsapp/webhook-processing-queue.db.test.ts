// Entrantes a través de la cola (API-002, BE-004, SRE-001). Ruta, firma y base
// reales; Meta y la IA, simuladas.
import crypto from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  inboundPayload,
  must,
  provider,
  statusPayload,
  textMessage,
  type Company,
} from '@/test/db/harness'

let work: (() => Promise<void>) | undefined
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (run: () => Promise<void>) => {
    work = run
  },
}))

import { POST as sharedWebhook } from '@/app/api/whatsapp/webhook/route'
import { POST as accountWebhook } from '@/app/api/whatsapp/webhook/[token]/route'
import { drainJobs } from '@/lib/jobs'
import { encrypt } from './encryption'

let queued: Company
let direct: Company
beforeAll(async () => {
  queued = await createCompany('queue-on')
  direct = await createCompany('queue-off')
  await must(
    admin.from('account_job_settings').insert({ account_id: queued.accountId, queue_enabled: true }).select(),
  )
})
afterAll(async () => {
  await dropCompany(queued)
  await dropCompany(direct)
})
beforeEach(async () => {
  provider.reset()
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
  const ids = [queued.accountId, direct.accountId]
  for (const table of ['automations', 'ai_configs', 'background_jobs', 'flows', 'flow_runs', 'webhook_endpoints']) {
    await must(admin.from(table).delete().in('account_id', ids).select('account_id'))
  }
})

let seq = 0
const phone = () => `5195${String(Date.now()).slice(-4)}${String(++seq).padStart(3, '0')}`
const wamid = () => `wamid.Q${Date.now()}${++seq}`

/** Lo que hace Meta: entregar. Lo que sigue al 200 se ejecuta aparte. */
async function deliver(body: unknown, secret = process.env.META_APP_SECRET!, company?: Company) {
  work = undefined
  const raw = JSON.stringify(body)
  const signature = crypto.createHmac('sha256', secret).update(raw).digest('hex')
  const request = new Request('http://localhost/api/whatsapp/webhook', {
    method: 'POST',
    headers: { 'x-hub-signature-256': `sha256=${signature}` },
    body: raw,
  })
  const response = company
    ? await accountWebhook(request, { params: Promise.resolve({ token: `t-${company.line}` }) })
    : await sharedWebhook(request)
  return response.status
}
const finishWork = () => work?.()
const receive = async (company: Company, ...messages: Array<Record<string, unknown>>) => {
  expect(await deliver(inboundPayload(company, ...messages))).toBe(200)
  await finishWork()
}

const jobs = (company: Company) =>
  must(admin.from('background_jobs').select('*').eq('account_id', company.accountId).order('id'))
/** Pasa el tiempo hasta el siguiente intento. */
async function nextAttempt(company: Company) {
  const past = new Date(Date.now() - 1000).toISOString()
  await admin.from('background_jobs').update({ run_at: past }).eq('account_id', company.accountId).eq('status', 'pending')
  await admin.from('background_jobs').update({ lease_until: past }).eq('account_id', company.accountId).eq('status', 'running')
  return drainJobs()
}
const stored = async (...ids: string[]) =>
  (await must(admin.from('messages').select('message_id').in('message_id', ids))).map((row) => row.message_id).sort()
const sentTo = (number: string) => provider.sentTo(number).map((body) => body.text?.body)

async function automation(company: Company, triggerType: string, text: string) {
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
  return row.id as string
}
const ai = (company: Company) =>
  must(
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

describe('antes de responder 200', () => {
  test.each([
    ['encendida', () => queued],
    ['apagada', () => direct],
  ])('con la cola %s, el mensaje ya está escrito', async (_label, company) => {
    const id = wamid()
    expect(await deliver(inboundPayload(company(), textMessage(phone(), 'hola', id)))).toBe(200)

    expect(JSON.stringify((await jobs(company())).map((job) => job.payload))).toContain(id)
    expect(await stored(id)).toEqual([])
    await finishWork()
    expect(await stored(id)).toEqual([id])
  })

  // La librería repite las lecturas fallidas durante unos segundos.
  test.each(['/whatsapp_config', '/account_job_settings', '/enqueue_background_jobs'])(
    'si no se pudo escribir (%s), Meta no recibe un 200 y al repetirlo entra una vez',
    async (failing) => {
      for (const company of [queued, direct]) {
        const message = textMessage(phone(), 'hola', wamid())
        provider.dbFail = (url) => url.includes(failing)
        expect(await deliver(inboundPayload(company, message))).toBe(503)
        expect(work).toBeUndefined()

        provider.dbFail = undefined
        await receive(company, message)
        await receive(company, message)
        expect(await stored(message.id)).toEqual([message.id])
      }
    },
    60_000,
  )

  test('un texto que la base no admite no impide guardar el mensaje', async () => {
    for (const company of [queued, direct]) {
      const id = wamid()
      await receive(company, textMessage(phone(), 'hola\u0000 \ud800', id))
      expect(await stored(id)).toEqual([id])
    }
  })

  test('por la URL de una empresa no se escribe nada de una línea de otra aplicación', async () => {
    const secret = 'synthetic-app-secret-q'
    const configure = (value: string | null) =>
      must(
        admin
          .from('whatsapp_config')
          .update({ meta_app_secret_encrypted: value })
          .eq('account_id', queued.accountId)
          .select('id'),
      )
    await configure(encrypt(secret))
    try {
      const [own, foreign] = [wamid(), wamid()]
      const body = inboundPayload(queued, textMessage(phone(), 'mía', own))
      body.entry.push(...inboundPayload(direct, textMessage(phone(), 'ajena', foreign)).entry)
      expect(await deliver(body, secret, queued)).toBe(200)
      await finishWork()
      expect(await stored(own, foreign)).toEqual([own])
      expect(await jobs(direct)).toEqual([])
    } finally {
      await configure(null)
    }
  })
})

describe('un fallo pasajero de la base', () => {
  test.each([
    ['el contacto', '/contacts', 'POST'],
    ['la conversación', '/conversations', 'POST'],
    ['el mensaje', '/record_inbound_message', 'POST'],
  ])('al guardar %s: el mensaje acaba guardado y atendido una vez', async (_label, path, method) => {
    for (const company of [queued, direct]) {
      await automation(company, 'new_contact_created', 'Contacto nuevo')
      await automation(company, 'first_inbound_message', 'Bienvenida')
      const number = phone()
      const id = wamid()
      let failures = 1
      provider.dbFail = (url, init) => url.includes(path) && init?.method === method && failures-- > 0

      await receive(company, textMessage(number, 'hola', id))
      expect(await stored(id)).toEqual([])

      const result = await nextAttempt(company)
      expect(result.failed).toBe(0)
      expect(await stored(id)).toEqual([id])
      // Sin cola, un contacto que ya se había creado no vuelve a ser nuevo.
      expect(sentTo(number)).toContain('Bienvenida')
      if (company === queued) expect(sentTo(number).sort()).toEqual(['Bienvenida', 'Contacto nuevo'])
      expect(new Set((await jobs(company)).map((job) => job.status))).toEqual(new Set(['done']))
      provider.reset()
    }
  })

  test('un estado que no se pudo guardar se aplica después', async () => {
    for (const company of [queued, direct]) {
      const chat = await createChat(company)
      const id = wamid()
      await must(
        admin
          .from('messages')
          .insert({ conversation_id: chat.conversationId, sender_type: 'agent', content_text: 'x', message_id: id, status: 'sent' })
          .select('id'),
      )
      let failures = 1
      provider.dbFail = (url) => url.includes('/apply_message_status') && failures-- > 0
      const status = { id, status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: chat.phone }
      expect(await deliver(statusPayload(company, status))).toBe(200)
      await finishWork()
      await nextAttempt(company)

      const row = await must(admin.from('messages').select('status').eq('message_id', id).single())
      expect(row.status).toBe('delivered')
    }
  })
})

describe('con la cola encendida', () => {
  test('una IA lenta con un cliente no retrasa el mensaje del siguiente', async () => {
    await ai(queued)
    let release = () => {}
    const waiting = new Promise<void>((resolve) => (release = resolve))
    provider.ai = async () => {
      await waiting
      return 'Respuesta de la IA'
    }
    await must(
      admin
        .from('webhook_endpoints')
        .insert({ account_id: queued.accountId, url: 'https://127.0.0.1/', secret: 'x', events: ['message.received'] })
        .select('id'),
    )
    const [first, second] = [wamid(), wamid()]
    const [a, b] = [phone(), phone()]
    expect(
      await deliver(inboundPayload(queued, textMessage(a, 'uno', first), textMessage(b, 'dos', second))),
    ).toBe(200)

    const running = finishWork()
    await vi.waitFor(async () => expect(await stored(first, second)).toHaveLength(2), { timeout: 2000 })
    // Tampoco retrasa el aviso a la integración de la empresa.
    await vi.waitFor(async () =>
      expect((await jobs(queued)).map((job) => job.dedupe_key?.split(':').slice(0, 2).join(':'))).toEqual(
        expect.arrayContaining([`message.received:${first}`, `message.received:${second}`]),
      ),
    )
    expect(sentTo(a)).toEqual([])
    release()
    await running
    expect([sentTo(a), sentTo(b)]).toEqual([['Respuesta de la IA'], ['Respuesta de la IA']])
  })

  test('dos mensajes del mismo chat se atienden de uno en uno y en orden', async () => {
    await ai(queued)
    let atOnce = 0
    let peak = 0
    provider.ai = async () => {
      peak = Math.max(peak, ++atOnce)
      await new Promise((resolve) => setTimeout(resolve, 50))
      atOnce -= 1
      return 'respuesta'
    }
    const number = phone()
    const ids = [wamid(), wamid(), wamid()]
    // Tres entregas seguidas, con el trabajo posterior a la vez.
    const running: Array<Promise<void> | undefined> = []
    for (const [i, id] of ids.entries()) {
      await deliver(inboundPayload(queued, textMessage(number, `mensaje ${i}`, id)))
      running.push(finishWork())
    }
    await Promise.all(running)

    expect(peak).toBe(1)
    const turns = (await jobs(queued)).filter((job) => job.kind === 'whatsapp.turn')
    expect(turns.map((job) => job.dedupe_key)).toEqual(ids)
    for (let i = 1; i < turns.length; i++) {
      expect(Date.parse(turns[i].started_at)).toBeGreaterThanOrEqual(Date.parse(turns[i - 1].finished_at))
    }
  })

  test('una entrega repetida se atiende una sola vez', async () => {
    await automation(queued, 'new_message_received', 'Recibido')
    const number = phone()
    const body = inboundPayload(queued, textMessage(number, 'hola', wamid()))
    const running = []
    for (let i = 0; i < 3; i++) {
      await deliver(body)
      running.push(finishWork())
    }
    await Promise.all(running)
    expect(sentTo(number)).toEqual(['Recibido'])
  })

  test('un mensaje que nunca se puede guardar no detiene a los demás, tampoco en su chat', async () => {
    const number = phone()
    const [bad, next, other] = [wamid(), wamid(), wamid()]
    await receive(
      queued,
      { ...textMessage(number, 'roto', bad), timestamp: 'ayer' },
      textMessage(number, 'sigue', next),
      textMessage(phone(), 'otro', other),
    )
    expect(await stored(bad, next, other)).toEqual([next, other].sort())
    const failed = (await jobs(queued)).filter((job) => job.status === 'failed')
    expect(failed).toMatchObject([{ dedupe_key: bad, payload: { message: { id: bad } } }])
  })

  test('al apagarla, lo pendiente se termina y lo nuevo va directo', async () => {
    const [before, after] = [wamid(), wamid()]
    await deliver(inboundPayload(queued, textMessage(phone(), 'antes', before)))
    const set = (queue_enabled: boolean) =>
      must(
        admin.from('account_job_settings').update({ queue_enabled }).eq('account_id', queued.accountId).select(),
      )
    await set(false)
    try {
      await receive(queued, textMessage(phone(), 'después', after))
      expect(await stored(before, after)).toEqual([before, after].sort())
    } finally {
      await set(true)
    }
    const kinds = (await jobs(queued)).map((job) => job.kind)
    expect(kinds).toEqual(['whatsapp.message', 'whatsapp.delivery', 'whatsapp.turn'])
  })
})

describe('un turno que se cortó a medias', () => {
  /** Deja el turno como lo dejaría un proceso muerto tras empezarlo. */
  async function interrupted(number: string, id: string, during: () => void | Promise<void>) {
    expect(await deliver(inboundPayload(queued, textMessage(number, 'hola', id)))).toBe(200)
    await drainJobs({ kinds: ['whatsapp.message'] })
    await must(
      admin
        .from('background_jobs')
        .update({
          status: 'running',
          attempts: 1,
          started_at: new Date().toISOString(),
          lease_token: crypto.randomUUID(),
          lease_until: new Date(Date.now() + 60_000).toISOString(),
        })
        .eq('kind', 'whatsapp.turn')
        .eq('dedupe_key', id)
        .select('id'),
    )
    await during()
    expect(await nextAttempt(queued)).toMatchObject({ failed: 0, retried: 0 })
  }
  const contactOf = async (number: string) =>
    must(
      admin.from('contacts').select('id, conversations(id)').eq('account_id', queued.accountId).eq('phone', number).single(),
    ) as unknown as Promise<{ id: string; conversations: Array<{ id: string }> }>

  test('la automatización que no había empezado se ejecuta', async () => {
    await automation(queued, 'new_message_received', 'Recibido')
    const number = phone()
    await interrupted(number, wamid(), () => {})
    expect(sentTo(number)).toEqual(['Recibido'])
  })

  test('la que había empezado no se repite', async () => {
    const automationId = await automation(queued, 'new_message_received', 'Recibido')
    const [number, id] = [phone(), wamid()]
    await interrupted(number, id, async () => {
      await must(
        admin
          .from('automation_logs')
          .insert({
            automation_id: automationId,
            account_id: queued.accountId,
            user_id: queued.ownerId,
            contact_id: (await contactOf(number)).id,
            trigger_event: 'new_message_received',
            source_id: id,
            status: 'running',
          })
          .select('id'),
      )
    })
    expect(sentTo(number)).toEqual([])
  })

  test.each([
    ['sin haber reservado el envío, la IA contesta', false, ['Respuesta de la IA'], 'replied'],
    ['con el envío reservado, no se arriesga a contestar dos veces', true, [], 'failed'],
  ])('%s', async (_label, send_reserved, sent, outcome) => {
    await ai(queued)
    const [number, id] = [phone(), wamid()]
    await interrupted(number, id, async () => {
      const contact = await contactOf(number)
      await must(
        admin
          .from('ai_reply_dispatches')
          .insert({
            account_id: queued.accountId,
            conversation_id: contact.conversations[0].id,
            source_kind: 'message',
            source_id: id,
            activity_at: new Date().toISOString(),
            send_reserved,
          })
          .select('id'),
      )
    })
    expect(sentTo(number)).toEqual(sent)
    const row = await must(admin.from('ai_reply_dispatches').select('outcome').eq('source_id', id).single())
    expect(row.outcome).toBe(outcome)
  })

  test.each([
    ['started', {}, false],
    ['reply_received', {}, false],
    ['reply_received', { ignored: true }, true],
  ])('el flujo que ya lo tenía (%s %j) no lo recibe otra vez', async (event_type, { ignored }: { ignored?: boolean }, automated) => {
    await automation(queued, 'new_message_received', 'Recibido')
    const [number, id] = [phone(), wamid()]
    await interrupted(number, id, async () => {
      const flow = await must(
        admin
          .from('flows')
          .insert({ account_id: queued.accountId, user_id: queued.ownerId, name: 'Menú', trigger_type: 'keyword' })
          .select('id')
          .single(),
      )
      const run = await must(
        admin
          .from('flow_runs')
          .insert({
            flow_id: flow.id,
            account_id: queued.accountId,
            user_id: queued.ownerId,
            contact_id: (await contactOf(number)).id,
            status: 'completed',
          })
          .select('id')
          .single(),
      )
      await must(
        admin
          .from('flow_run_events')
          .insert({ flow_run_id: run.id, event_type, payload: { meta_message_id: id } })
          .select('id'),
      )
      if (ignored) {
        await must(
          admin
            .from('flow_run_events')
            .insert({ flow_run_id: run.id, event_type: 'fallback_fired', payload: { action: 'ignore' } })
            .select('id'),
        )
      }
    })
    expect(sentTo(number)).toEqual(automated ? ['Recibido'] : [])
  })
})
