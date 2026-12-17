// Prueba de aceptación de la cola (API-002, SRE-001): un proceso aparte recibe
// diez mensajes, muere con SIGKILL a la mitad y otro termina el trabajo.
import { spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

import { admin, createCompany, dropCompany, inboundPayload, must, textMessage, type Company } from '@/test/db/harness'

// Arranca varios procesos: con la máquina ocupada, cada uno tarda.
vi.setConfig({ testTimeout: 180_000 })

const TURNS_AT_ONCE = 6 // `perAccount` de los trabajos que atienden mensajes

let company: Company
let meta: http.Server
/** Teléfonos a los que Meta recibió un envío, y las respuestas que retiene. */
let sent: string[] = []
let held: Array<() => void> = []
let hold = false

beforeAll(async () => {
  meta = http.createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    sent.push(JSON.parse(Buffer.concat(chunks).toString()).to)
    const answer = () => {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ messages: [{ id: `wamid.R${crypto.randomUUID()}` }] }))
    }
    if (hold) held.push(answer)
    else answer()
  })
  await new Promise<void>((resolve) => meta.listen(0, '127.0.0.1', resolve))
})
afterAll(() => new Promise((resolve) => meta.close(resolve)))

beforeEach(async () => {
  sent = []
  held = []
  hold = false
  company = await createCompany('recovery')
  const automation = await must(
    admin
      .from('automations')
      .insert({
        account_id: company.accountId,
        user_id: company.ownerId,
        name: 'Recibido',
        trigger_type: 'new_message_received',
        is_active: true,
      })
      .select('id')
      .single(),
  )
  await must(
    admin
      .from('automation_steps')
      .insert({ automation_id: automation.id, step_type: 'send_message', step_config: { text: 'Recibido' }, position: 0 })
      .select(),
  )
})

const children = new Set<ChildProcess>()
afterEach(async () => {
  for (const child of children) await kill(child)
  await dropCompany(company)
})

async function start() {
  const root = process.cwd()
  const child = spawn(process.execPath, [path.join(root, 'src/lib/jobs/acceptance/process.mjs'), root], {
    env: {
      ...process.env,
      NODE_ENV: 'development',
      META_DOUBLE_URL: `http://127.0.0.1:${(meta.address() as AddressInfo).port}`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  children.add(child)
  let output = ''
  const port = await new Promise<number>((resolve, reject) => {
    const read = (chunk: Buffer) => {
      output += chunk
      const found = /port:(\d+)/.exec(output)
      if (found) resolve(Number(found[1]))
    }
    child.stdout!.on('data', read)
    child.stderr!.on('data', read)
    child.once('exit', () => reject(new Error(output)))
  })
  return { child, port }
}

async function kill(child: ChildProcess) {
  children.delete(child)
  if (child.exitCode !== null || child.signalCode !== null) return
  const gone = new Promise((resolve) => child.once('exit', resolve))
  child.kill('SIGKILL')
  await gone
}

/** `fetch` está simulado en este proceso. */
const post = (port: number, url: string, body = '', headers = {}) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path: url, method: 'POST', headers }, (response) => {
      let text = ''
      response.on('data', (chunk) => (text += chunk))
      response.on('end', () => resolve({ status: response.statusCode!, body: text }))
    })
    request.on('error', reject)
    request.end(body)
  })

const deliver = (port: number, body: unknown) => {
  const raw = JSON.stringify(body)
  const signature = crypto.createHmac('sha256', process.env.META_APP_SECRET!).update(raw).digest('hex')
  return post(port, '/webhook', raw, { 'x-hub-signature-256': `sha256=${signature}` })
}

async function until(done: () => boolean | Promise<boolean>) {
  const limit = Date.now() + 60_000
  while (!(await done())) {
    if (Date.now() > limit) throw new Error('No ocurrió a tiempo')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const enableQueue = () =>
  must(admin.from('account_job_settings').insert({ account_id: company.accountId, queue_enabled: true }).select())

const batch = () => {
  const stamp = String(Date.now()).slice(-6)
  const messages = Array.from({ length: 10 }, (_, i) => textMessage(`519${stamp}${String(i).padStart(2, '0')}`, `hola ${i}`))
  return { phones: messages.map((m) => m.from), ids: messages.map((m) => m.id), body: inboundPayload(company, ...messages) }
}

/** Otro proceso, con las reservas del muerto ya caducadas, y la pasada del cron. */
async function recover() {
  const { port } = await start()
  await must(
    admin
      .from('background_jobs')
      .update({ lease_until: new Date(Date.now() - 1000).toISOString() })
      .eq('account_id', company.accountId)
      .eq('status', 'running')
      .select('id'),
  )
  const result = JSON.parse((await post(port, '/drain')).body)
  expect(result).toMatchObject({ failed: 0, retried: 0 })
}

async function expectStoredOnce(ids: string[]) {
  const rows = await must(admin.from('messages').select('message_id').in('message_id', ids))
  expect(rows.map((row) => row.message_id).sort()).toEqual([...ids].sort())
  const jobs = await must(admin.from('background_jobs').select('status').eq('account_id', company.accountId))
  expect(new Set(jobs.map((job) => job.status))).toEqual(new Set(['done']))
}

test('SIGKILL a mitad de diez mensajes: diez guardados y atendidos una vez', async () => {
  await enableQueue()
  const { phones, ids, body } = batch()
  hold = true
  const first = await start()
  expect((await deliver(first.port, body)).status).toBe(200)
  // Seis respuestas enviándose y cuatro mensajes esperando turno.
  await until(() => sent.length === TURNS_AT_ONCE)
  await kill(first.child)
  hold = false

  await recover()

  await expectStoredOnce(ids)
  expect([...sent].sort()).toEqual([...phones].sort())
})

test('SIGKILL en cualquier momento tras el 200: nada se pierde ni se envía dos veces', async () => {
  await enableQueue()
  for (const wait of [0, 30, 80, 160]) {
    sent = []
    const { phones, ids, body } = batch()
    const first = await start()
    expect((await deliver(first.port, body)).status).toBe(200)
    await new Promise((resolve) => setTimeout(resolve, wait))
    await kill(first.child)

    await recover()

    await expectStoredOnce(ids)
    expect(new Set(sent).size).toBe(sent.length)
    // Si a alguien no le llegó, la automatización había empezado y consta.
    const logs = await must(
      admin
        .from('automation_logs')
        .select('contacts!inner(phone)')
        .eq('account_id', company.accountId)
        .in('contacts.phone', phones)
        .returns<Array<{ contacts: { phone: string } }>>(),
    )
    expect(logs.map((row) => row.contacts.phone).sort()).toEqual([...phones].sort())
  }
})

test('con la cola apagada tampoco se pierde ningún mensaje', async () => {
  const { ids, body } = batch()
  hold = true
  const first = await start()
  expect((await deliver(first.port, body)).status).toBe(200)
  await until(() => sent.length === 1)
  await kill(first.child)
  hold = false

  await recover()

  await expectStoredOnce(ids)
  expect(new Set(sent).size).toBe(sent.length)
})
