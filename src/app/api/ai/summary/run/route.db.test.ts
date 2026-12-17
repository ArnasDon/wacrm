// «Generar notas» contra la base real: qué se pide, qué se gasta y quién puede.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { runAiSummaryJobs } from '@/lib/ai/summary'
import { __resetRateLimitForTests } from '@/lib/rate-limit'
import { encrypt } from '@/lib/whatsapp/encryption'
import { admin, createChat, createCompany, dropCompany, must, provider, ROLES, type Company, type Role } from '@/test/db/harness'

const session = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => session.client }))
const { GET, POST, DELETE } = await import('./route')

let a: Company
let b: Company
beforeAll(async () => {
  a = await createCompany('notas-a')
  b = await createCompany('notas-b')
})
beforeEach(async () => {
  vi.restoreAllMocks()
  provider.reset()
  __resetRateLimitForTests()
  for (const company of [a, b]) {
    for (const table of ['contacts', 'ai_summary_runs', 'ai_configs']) {
      await must(admin.from(table).delete().eq('account_id', company.accountId).select('account_id'))
    }
    // Los dos resúmenes automáticos, apagados: es como viene una empresa nueva.
    await configure(company, {})
  }
})
afterAll(async () => {
  await dropCompany(a)
  await dropCompany(b)
})

const configure = (company: Company, fields: Record<string, unknown>) => must(admin.from('ai_configs').upsert({
  account_id: company.accountId, provider: 'openai', model: 'm', api_key: encrypt('k'), is_active: true, ...fields,
}, { onConflict: 'account_id' }).select('account_id'))

const DAY = 86_400_000
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString()
const say = (conversationId: string, content_text: string) => must(admin.from('messages').insert({
  conversation_id: conversationId, sender_type: 'customer', content_type: 'text', content_text,
}).select('id'))
async function chat(company: Company, text = 'hola', days = 1) {
  const { conversationId } = await createChat(company)
  await say(conversationId, text)
  await must(admin.from('conversations').update({ last_message_at: ago(days) }).eq('id', conversationId).select('id'))
  return conversationId
}
const chats = (company: Company, count: number) => Promise.all(Array.from({ length: count }, () => chat(company)))

const as = (company: Company, role: Role = 'admin') => { session.client = company.members[role].client }
const read = (days: string | number = 30) => GET(new Request(`http://localhost/api/ai/summary/run?days=${days}`))
const start = (days: unknown = 30) => POST(new Request('http://localhost/api/ai/summary/run', {
  method: 'POST', body: JSON.stringify({ days }),
}))
const status = async (company: Company, days: string | number = 30) => {
  as(company)
  return (await read(days)).json()
}
const drain = (limit = 50) => runAiSummaryJobs(admin, { limit })
const job = async (conversationId: string) => (await admin.from('ai_summary_jobs')
  .select('*').eq('conversation_id', conversationId).maybeSingle()).data
const note = async (conversationId: string) => (await admin.from('ai_conversation_summaries')
  .select('note_text, updated_at').eq('conversation_id', conversationId).maybeSingle()).data
/** Sin esperar a que pase el tiempo entre intentos. */
const retryNow = () => must(admin.from('ai_summary_jobs')
  .update({ available_at: ago(0) }).not('conversation_id', 'is', null).select('conversation_id'))
const closeChat = (conversationId: string) => must(admin.from('conversations')
  .update({ status: 'closed' }).eq('id', conversationId).select('id'))
const silence = () => vi.spyOn(console, 'error').mockImplementation(() => {})

describe('gasto', () => {
  it('crea la que falta, amplía la atrasada solo con lo nuevo y no llama a la IA por la que está al día', async () => {
    const outdated = await chat(a, 'quiero cinco unidades')
    const current = await chat(a, 'ya tengo mi nota')
    as(a)
    await start()
    provider.ai = async () => '- Nota anterior'
    await drain()
    const before = await note(current)
    await say(outdated, 'mejor siete')
    const missing = await chat(a, 'recién llegado')

    expect(await status(a)).toMatchObject({ ai: 'ready', missing: 1, outdated: 1 })
    provider.reset()
    provider.ai = async () => '- Nota nueva'
    const started = await (await start()).json()
    expect(started.run).toMatchObject({ state: 'running', pending: 2, done: 0 })
    expect(await drain()).toMatchObject({ claimed: 2, generated: 2 })

    expect(provider.calls).toHaveLength(2)
    const sent = provider.calls.map((call) => JSON.stringify(call.body))
    const extension = sent.find((body) => body.includes('mejor siete'))!
    expect(extension).toContain('- Nota anterior')
    expect(extension).not.toContain('quiero cinco unidades')
    expect(sent.join()).not.toContain('ya tengo mi nota')
    expect(await note(current)).toEqual(before)
    expect((await note(missing))?.note_text).toBe('- Nota nueva')
    expect(await status(a)).toMatchObject({
      missing: 0, outdated: 0, minutes: 0, run: { state: 'finished', pending: 0, done: 2, failed: 0, cancelled: 0 },
    })
  })

  it('con todo al día no encola ni llama', async () => {
    await chat(a)
    as(a)
    await start()
    await drain()
    provider.reset()
    const again = await (await start()).json()
    // Queda a la vista el resultado anterior.
    expect(again).toMatchObject({ missing: 0, outdated: 0, run: { state: 'finished', done: 1 } })
    expect(await drain()).toMatchObject({ claimed: 0 })
    expect(provider.calls).toHaveLength(0)
  })

  it('dos pulsaciones a la vez son una sola petición', async () => {
    await chats(a, 5)
    as(a)
    const [first, second] = await Promise.all([start(), start()])
    expect([first.status, second.status]).toEqual([200, 200])
    expect((await (await start()).json()).run).toMatchObject({ pending: 5 })
    expect(await drain()).toMatchObject({ generated: 5 })
    expect(provider.calls).toHaveLength(5)
    expect((await status(a)).run).toMatchObject({ done: 5, pending: 0 })
  })

  it('veinte pulsaciones directas a la base dejan un trabajo por chat', async () => {
    await chats(a, 3)
    const answers = await Promise.all(Array.from({ length: 20 }, () =>
      must(admin.rpc('start_ai_summary_run', { p_account: a.accountId, p_since: null })).catch(() => null)))
    expect(answers.filter((answer) => answer === 3)).toHaveLength(1)
    expect(await drain()).toMatchObject({ claimed: 3, generated: 3 })
    expect(provider.calls).toHaveLength(3)
  })

  it.each(['antes', 'después', 'a la vez'])('la pasada diaria %s de pulsar no repite notas', async (order) => {
    await configure(a, { summary_daily_enabled: true, summary_time_zone: 'UTC' })
    await must(admin.from('ai_summary_daily_state').update({ next_run_at: ago(1) }).eq('account_id', a.accountId).select('account_id'))
    const ids = await chats(a, 4)
    as(a)
    const daily = () => must(admin.rpc('enqueue_due_ai_summary_jobs'))
    if (order === 'antes') { await daily(); await start() }
    if (order === 'después') { await start(); await daily() }
    if (order === 'a la vez') await Promise.all([daily(), start()])

    const { count } = await admin.from('ai_summary_jobs').select('*', { count: 'exact', head: true }).in('conversation_id', ids)
    expect(count).toBe(4)
    await drain()
    expect(provider.calls).toHaveLength(4)
    expect((await status(a)).run).toMatchObject({ state: 'finished', done: 4, failed: 0 })
  })

  it('pulsar mientras la automática está escribiendo esa nota no la paga dos veces', async () => {
    await configure(a, { summary_on_close: true })
    const id = await chat(a)
    await closeChat(id)
    as(a)
    provider.ai = async () => {
      await start()
      return '- Nota'
    }
    await drain()
    expect(provider.calls).toHaveLength(1)
    expect((await status(a)).run).toMatchObject({ state: 'finished', done: 1, failed: 0 })
  })
})

describe('automáticos', () => {
  it('con los dos apagados, se hace lo pedido a mano y se descarta lo demás', async () => {
    const asked = await chat(a)
    const other = await chat(b)
    await must(admin.from('ai_summary_jobs').insert({ conversation_id: other }).select('conversation_id'))
    as(a)
    await start()
    expect(await drain()).toMatchObject({ generated: 1, skipped: 1 })
    expect(await note(asked)).not.toBeNull()
    expect(await note(other)).toBeNull()
  })

  it('pulsar rescata la que se iba a descartar', async () => {
    const id = await chat(a)
    await must(admin.from('ai_summary_jobs').insert({ conversation_id: id }).select('conversation_id'))
    as(a)
    await start()
    await drain()
    expect(await note(id)).not.toBeNull()
    expect((await status(a)).run).toMatchObject({ done: 1, failed: 0 })
  })

  it('pulsar mientras se está descartando no pierde la petición', async () => {
    const id = await chat(a)
    await must(admin.from('ai_summary_jobs').insert({ conversation_id: id }).select('conversation_id'))
    const [claimed] = await must(admin.rpc('claim_next_ai_summary_job', { p_served: [] }))
    as(a)
    await start()
    await must(admin.rpc('finish_ai_summary_job', {
      target_conversation_id: id, token: claimed.lease_token, claimed_request_version: claimed.request_version,
    }))
    await drain()
    expect(await note(id)).not.toBeNull()
    expect((await status(a)).run).toMatchObject({ state: 'finished', done: 1, failed: 0 })
  })

  it('un chat que se cierra no espera detrás de una petición larga', async () => {
    await configure(b, { summary_on_close: true })
    await chats(a, 3)
    as(a)
    await start()
    const closed = await chat(b)
    await closeChat(closed)
    await drain(1)
    expect(await note(closed)).not.toBeNull()
  })

  it('la versión anterior de la aplicación no toma lo pedido a mano', async () => {
    const id = await chat(a)
    as(a)
    await start()
    expect(await must(admin.rpc('claim_ai_summary_job'))).toEqual([])
    await must(admin.rpc('enqueue_ai_summary_job', { target_conversation_id: id }).select())
    expect(await must(admin.rpc('claim_ai_summary_job'))).toMatchObject([{ conversation_id: id }])
  })

  it('si una versión anterior descarta la nota, no cuenta como hecha', async () => {
    const id = await chat(a)
    as(a)
    await start()
    const [claimed] = await must(admin.rpc('claim_next_ai_summary_job', { p_served: [] }))
    await must(admin.rpc('finish_ai_summary_job', {
      target_conversation_id: id, token: claimed.lease_token, claimed_request_version: claimed.request_version,
    }))
    expect((await status(a)).run).toMatchObject({ state: 'finished', done: 0, failed: 1 })
  })

  it('una petición larga no cuenta como cola atascada', async () => {
    const id = await chat(a)
    as(a)
    await start()
    await must(admin.from('ai_summary_jobs').update({ available_at: ago(1) }).eq('conversation_id', id).select('conversation_id'))
    const oldest = async () => (await must(admin.rpc('operations_snapshot'))).summaries_due.oldest
    expect(await oldest()).toBeNull()
    // Para la automática empieza a esperar cuando la pide ella, también si luego se detiene lo manual.
    await must(admin.rpc('enqueue_ai_summary_job', { target_conversation_id: id }).select())
    expect(Date.now() - Date.parse(await oldest())).toBeLessThan(60_000)
    await DELETE()
    expect(Date.now() - Date.parse(await oldest())).toBeLessThan(60_000)
  })
})

describe('detener', () => {
  it('retira lo que no ha empezado y deja terminar la que está en marcha', async () => {
    await chats(a, 4)
    as(a)
    await start()
    let stopping
    provider.ai = async () => {
      stopping = await (await DELETE()).json()
      return '- Nota'
    }
    expect(await drain()).toMatchObject({ claimed: 1, generated: 1 })
    expect(stopping).toMatchObject({ run: { state: 'stopping', pending: 1, cancelled: 3 } })
    expect(provider.calls).toHaveLength(1)
    expect(await status(a)).toMatchObject({ missing: 3, run: { state: 'stopped', pending: 0, done: 1, cancelled: 3, failed: 0 } })
    // Y se puede volver a pedir.
    expect((await (await start()).json()).run).toMatchObject({ state: 'running', pending: 3, cancelled: 0 })
  })

  it('no quita de la cola las que también pidió la tarea automática', async () => {
    await configure(a, { summary_on_close: true })
    const [before, after, manual] = await chats(a, 3)
    await closeChat(before)
    as(a)
    await start()
    await closeChat(after)
    expect((await (await DELETE()).json()).run).toMatchObject({ state: 'stopped', cancelled: 3 })
    expect(await job(before)).toMatchObject({ manual_version: null })
    expect(await job(after)).toMatchObject({ manual_version: null })
    expect(await job(manual)).toBeNull()
    await drain()
    expect(provider.calls).toHaveLength(2)
    expect((await status(a)).run).toMatchObject({ done: 0, cancelled: 3 })
  })

  it('la que falla después de detener no se reintenta', async () => {
    silence()
    const id = await chat(a)
    as(a)
    await start()
    provider.ai = async () => {
      await DELETE()
      throw new Error('sin red')
    }
    await drain()
    expect(await job(id)).toBeNull()
    expect((await status(a)).run).toMatchObject({ state: 'stopped', failed: 1, cancelled: 0 })
  })

  it('sin nada en marcha no cambia nada', async () => {
    as(a)
    expect((await (await DELETE()).json()).run).toBeNull()
  })
})

describe('proveedor caído', () => {
  it('a los tres intentos queda como fallida y no se llama más', async () => {
    silence()
    await chat(a)
    as(a)
    await start()
    provider.ai = async () => { throw new Error('sin red') }
    for (let i = 0; i < 6; i++) {
      await drain()
      if (i < 2) await retryNow()
    }
    expect(provider.calls).toHaveLength(3)
    expect((await status(a)).run).toMatchObject({ state: 'finished', pending: 0, done: 0, failed: 1, error: 'network_error' })
  })

  it('la automática sigue reintentando como siempre', async () => {
    silence()
    await configure(a, { summary_on_close: true })
    const id = await chat(a)
    await closeChat(id)
    as(a)
    await start()
    provider.ai = async () => { throw new Error('sin red') }
    for (let i = 0; i < 5; i++) {
      await drain()
      await retryNow()
    }
    expect(provider.calls).toHaveLength(5)
    expect(await job(id)).toMatchObject({ manual_version: null, attempts: 5 })
    expect((await status(a)).run).toMatchObject({ state: 'finished', failed: 1 })
  })

  it('con la clave rechazada se cierra entera en una llamada', async () => {
    silence()
    await chats(a, 5)
    as(a)
    await start()
    provider.ai = async () => Response.json({ error: { message: 'no' } }, { status: 401 })
    await drain()
    expect(provider.calls).toHaveLength(1)
    expect((await status(a)).run).toMatchObject({ state: 'finished', pending: 0, failed: 5, error: 'invalid_key' })
  })

  it('diez minutos sin que salga ninguna la cierran; una que sale reinicia la cuenta', async () => {
    silence()
    await chats(a, 4)
    as(a)
    await start()
    const failingSince = (value: string) => must(admin.from('ai_summary_runs')
      .update({ failing_since: value }).eq('account_id', a.accountId).select('account_id'))
    provider.ai = async () => { throw new Error('sin red') }
    await drain(1)
    await failingSince(new Date(Date.now() - 11 * 60_000).toISOString())
    provider.ai = async () => '- Nota'
    await drain(1)
    provider.ai = async () => { throw new Error('sin red') }
    await drain(1)
    expect((await status(a)).run).toMatchObject({ state: 'running', pending: 3, done: 1, failed: 0 })
    // Un segundo fallo suelto, aunque haya pasado el tiempo, no basta: hacen falta tres seguidos.
    await failingSince(new Date(Date.now() - 11 * 60_000).toISOString())
    await drain(1)
    expect((await status(a)).run).toMatchObject({ state: 'running', pending: 3, done: 1, failed: 0 })
    await retryNow()
    await drain(1)
    expect((await status(a)).run).toMatchObject({ state: 'finished', pending: 0, done: 1, failed: 3 })
  })

  it('lo que el proveedor rechaza no se repite ni pasa por tarea atascada', async () => {
    silence()
    await chats(a, 3)
    as(a)
    await start()
    provider.ai = async () => Response.json({ error: { message: 'no such model' } }, { status: 404 })
    expect(await drain()).toMatchObject({ claimed: 3, retried: 0, failed: 3 })
    expect(provider.calls).toHaveLength(3)
    expect((await status(a)).run).toMatchObject({ state: 'finished', pending: 0, failed: 3, error: 'provider_rejected' })
  })

  it('los intentos que ya llevaba la automática no aplazan la pedida', async () => {
    silence()
    await configure(a, { summary_on_close: true })
    const id = await chat(a)
    await closeChat(id)
    await must(admin.from('ai_summary_jobs').update({ attempts: 9 }).eq('conversation_id', id).select('conversation_id'))
    as(a)
    await start()
    provider.ai = async () => { throw new Error('sin red') }
    await drain()
    expect(Date.parse((await job(id)).available_at) - Date.now()).toBeLessThan(2 * 60_000)
  })

  describe('si el proceso se apaga a mitad de una nota', () => {
    /** La toma y nadie vuelve a saber de ella. */
    const interrupt = async () => {
      const { data } = await admin.rpc('claim_next_ai_summary_job', { p_served: [] })
      if (data?.length) await must(admin.from('ai_summary_jobs').update({ lease_until: ago(0) })
        .eq('conversation_id', data[0].conversation_id).select('conversation_id'))
      return data?.length ?? 0
    }

    it('cuenta como intento, y a la tercera queda como fallida', async () => {
      await chat(a)
      as(a)
      await start()
      expect([await interrupt(), await interrupt(), await interrupt(), await interrupt()]).toEqual([1, 1, 1, 0])
      expect((await status(a)).run).toMatchObject({ state: 'finished', pending: 0, failed: 1, error: 'summary_interrupted' })
    })

    it('una sola vez, la nota sale en el siguiente intento', async () => {
      await chat(a)
      as(a)
      await start()
      await interrupt()
      expect(await drain()).toMatchObject({ generated: 1 })
      expect((await status(a)).run).toMatchObject({ state: 'finished', done: 1, failed: 0 })
    })

    it('con la petición detenida no se vuelve a empezar', async () => {
      await chat(a)
      as(a)
      await start()
      const { data } = await admin.rpc('claim_next_ai_summary_job', { p_served: [] })
      expect((await (await DELETE()).json()).run).toMatchObject({ state: 'stopping', pending: 1 })
      await must(admin.from('ai_summary_jobs').update({ lease_until: ago(0) })
        .eq('conversation_id', data![0].conversation_id).select('conversation_id'))
      expect(await drain()).toMatchObject({ claimed: 0 })
      expect((await status(a)).run).toMatchObject({ state: 'stopped', pending: 0, cancelled: 1, failed: 0 })
    })
  })

  it('apagar la IA a mitad la cierra sin llamar', async () => {
    silence()
    await chats(a, 3)
    as(a)
    await start()
    await configure(a, { is_active: false })
    await drain()
    expect(provider.calls).toHaveLength(0)
    expect(await status(a)).toMatchObject({ ai: 'inactive', run: { state: 'finished', failed: 3, error: 'not_configured' } })
  })
})

describe('quién y qué', () => {
  it('los cinco roles: solo propietario y administrador', async () => {
    await chat(a)
    for (const role of ROLES) {
      as(a, role)
      const expected = role === 'owner' || role === 'admin' ? 200 : 403
      expect([role, (await read()).status, (await start()).status, (await DELETE()).status])
        .toEqual([role, expected, expected, expected])
    }
    const direct = await a.members.owner.client.from('ai_summary_runs').select('*')
    expect(direct.error?.code).toBe('42501')
    const rpc = await a.members.owner.client.rpc('start_ai_summary_run', { p_account: a.accountId, p_since: null })
    expect(rpc.error?.code).toBe('42501')
  })

  it('una empresa no ve, pide ni detiene lo de otra', async () => {
    await chats(a, 2)
    const foreign = await chats(b, 3)
    as(a)
    expect(await (await start(null)).json()).toMatchObject({ run: { pending: 2 } })
    expect(await status(b)).toMatchObject({ missing: 3, run: null })
    for (const id of foreign) expect(await job(id)).toBeNull()
    as(b)
    await start()
    await DELETE()
    expect((await status(a)).run).toMatchObject({ state: 'running', pending: 2 })
    await drain()
    expect((await status(a)).run).toMatchObject({ done: 2 })
    expect((await status(b)).run).toMatchObject({ done: 0, cancelled: 3 })
  })

  it('elige por actividad y no cuenta un chat sin mensajes', async () => {
    await chat(a, 'hola', 10)
    await chat(a, 'hola', 60)
    await chat(a, 'hola', 200)
    const emptied = await chat(a)
    await must(admin.from('messages').delete().eq('conversation_id', emptied).select('id'))
    expect((await status(a, 30)).missing).toBe(1)
    expect((await status(a, 90)).missing).toBe(2)
    expect((await status(a, 'all')).missing).toBe(3)
    expect((await start(90)).status).toBe(200)
    expect((await status(a)).run.pending).toBe(2)
    for (const days of [7, '30', 'all', {}]) expect((await start(days)).status).toBe(400)
    expect((await read('7')).status).toBe(400)
  })

  it.each([
    ['inactive', { is_active: false }],
    ['missing_key', null],
    ['key_unreadable', { api_key: 'ilegible' }],
  ])('sin IA que usar lo dice antes y no encola: %s', async (ai, fields) => {
    const id = await chat(a)
    if (fields) await configure(a, fields)
    else await must(admin.from('ai_configs').delete().eq('account_id', a.accountId).select('account_id'))
    expect(await status(a)).toMatchObject({ ai, missing: 1 })
    const refused = await start()
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ code: 'ai_not_ready' })
    expect(await job(id)).toBeNull()
  })

  it('borrar un chat o la empresa no deja restos ni cuenta como hecho', async () => {
    const company = await createCompany('notas-c')
    await configure(company, {})
    const [gone] = await chats(company, 2)
    as(company)
    await start()
    await must(admin.from('conversations').delete().eq('id', gone).select('id'))
    expect((await status(company)).run).toMatchObject({ pending: 1, done: 0, failed: 0 })
    expect((await admin.from('accounts').delete().eq('id', company.accountId)).error).toBeNull()
    expect(await must(admin.from('ai_summary_runs').select('account_id').eq('account_id', company.accountId))).toEqual([])
    await dropCompany(company)
  })
})
