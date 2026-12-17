// Contrato C-2: la cola sobre la base real (API-002, BE-004, SRE-001).
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

import { admin, createCompany, dropCompany, must, type Company } from '@/test/db/harness'

import { PermanentJobError, drainJobs, enqueue, enqueueMany, isQueueEnabled, registerHandler, type JobContext } from '.'

let a: Company
let b: Company
beforeAll(async () => {
  a = await createCompany('jobs-a')
  b = await createCompany('jobs-b')
})
afterAll(async () => {
  await dropCompany(a)
  await dropCompany(b)
})
beforeEach(async () => {
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
  await must(admin.from('background_jobs').delete().in('account_id', [a.accountId, b.accountId]).select('id'))
})

let seq = 0
/** Un tipo por prueba: ninguna ve los trabajos de otra. */
const newKind = () => `test.${Date.now()}.${++seq}`
const drain = (kind: string, options = {}) => drainJobs({ kinds: [kind], ...options })
const rows = (kind: string) =>
  must(admin.from('background_jobs').select('*').eq('kind', kind).order('id'))
const makeDue = (kind: string) =>
  must(
    admin
      .from('background_jobs')
      .update({ run_at: new Date(Date.now() - 60_000).toISOString() })
      .eq('kind', kind)
      .eq('status', 'pending')
      .select('id'),
  )
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test('un trabajo se ejecuta una vez, con su empresa, y no guarda el contenido al terminar', async () => {
  const kind = newKind()
  const seen: Array<{ payload: unknown; job: JobContext }> = []
  registerHandler(kind, async (payload, job) => void seen.push({ payload, job }))

  const { id, created } = await enqueue(kind, a.accountId, { hola: 'mundo' })
  expect(created).toBe(true)
  // Dos procesos a la vez.
  const results = await Promise.all([drain(kind), drain(kind)])

  expect(seen).toHaveLength(1)
  expect(seen[0]).toMatchObject({ payload: { hola: 'mundo' }, job: { id, accountId: a.accountId, kind, attempt: 1 } })
  expect(results.reduce((sum, r) => sum + r.processed, 0)).toBe(1)
  expect(await rows(kind)).toMatchObject([{ status: 'done', payload: {}, attempts: 1 }])
})

test('la misma clave no repite el trabajo, tampoco después de terminado', async () => {
  const kind = newKind()
  const run = vi.fn(async () => {})
  registerHandler(kind, run)

  const results = await enqueueMany([
    { kind, accountId: a.accountId, payload: 1, dedupeKey: 'x' },
    { kind, accountId: a.accountId, payload: 2, dedupeKey: 'x' },
    { kind, accountId: a.accountId, payload: 3 },
    { kind, accountId: b.accountId, payload: 4, dedupeKey: 'x' },
  ])
  expect(results.map((r) => r.created)).toEqual([true, false, true, true])
  await drain(kind)
  expect(await enqueue(kind, a.accountId, 5, { dedupeKey: 'x' })).toEqual({ id: null, created: false })
  await drain(kind)

  expect(run.mock.calls.map(([payload]: unknown[]) => payload).sort()).toEqual([1, 3, 4])
})

test('con runAt no empieza antes', async () => {
  const kind = newKind()
  const run = vi.fn(async () => {})
  registerHandler(kind, run)
  await enqueue(kind, a.accountId, {}, { runAt: new Date(Date.now() + 3600_000) })

  expect(await drain(kind)).toMatchObject({ processed: 0 })
  expect(run).not.toHaveBeenCalled()
  await makeDue(kind)
  expect(await drain(kind)).toMatchObject({ processed: 1 })
})

describe('fallos', () => {
  test('un fallo pasajero se reintenta más tarde y no cuenta como fallido', async () => {
    const kind = newKind()
    const attempts: number[] = []
    registerHandler(kind, async (_payload, job) => {
      attempts.push(job.attempt)
      if (job.attempt === 1) throw new Error('caída')
    })
    await enqueue(kind, a.accountId, { dato: 1 })

    expect(await drain(kind)).toMatchObject({ processed: 0, failed: 0, retried: 1 })
    const [waiting] = await rows(kind)
    expect(waiting).toMatchObject({ status: 'pending', payload: { dato: 1 }, last_error: 'caída' })
    expect(Date.parse(waiting.run_at)).toBeGreaterThan(Date.now())

    await makeDue(kind)
    expect(await drain(kind)).toMatchObject({ processed: 1, failed: 0 })
    expect(attempts).toEqual([1, 2])
  })

  test('el que falla siempre se abandona, conserva su contenido y deja pasar a los de detrás', async () => {
    const kind = newKind()
    const done: unknown[] = []
    registerHandler<string>(
      kind,
      async (payload) => {
        if (payload === 'roto') throw new Error('no se puede')
        done.push(payload)
      },
      { maxAttempts: 3, backoffMs: [0] },
    )
    await enqueueMany(
      ['roto', 'sigue'].map((payload) => ({ kind, accountId: a.accountId, payload, orderKey: 'chat' })),
    )
    await enqueue(kind, a.accountId, 'otro chat', { orderKey: 'otro' })

    const result = await drain(kind)

    expect(result).toMatchObject({ processed: 2, failed: 1, retried: 2 })
    expect(done.sort()).toEqual(['otro chat', 'sigue'])
    expect((await rows(kind))[0]).toMatchObject({ status: 'failed', attempts: 3, payload: 'roto' })
  })

  test('un fallo definitivo no se reintenta', async () => {
    const kind = newKind()
    registerHandler(kind, async () => {
      throw new PermanentJobError('no existe')
    })
    await enqueue(kind, a.accountId, {})
    expect(await drain(kind)).toMatchObject({ failed: 1, retried: 0 })
  })

  test('el que pasa de su tiempo se corta y se reintenta', async () => {
    const kind = newKind()
    let aborted = false
    registerHandler(
      kind,
      (_payload, job) =>
        new Promise(() => job.signal.addEventListener('abort', () => (aborted = true))),
      { timeoutMs: 50 },
    )
    await enqueue(kind, a.accountId, {})
    expect(await drain(kind)).toMatchObject({ retried: 1 })
    expect(aborted).toBe(true)
  })
})

describe('reservas', () => {
  const abandon = (kind: string, attempts = 1) =>
    must(
      admin
        .from('background_jobs')
        .update({
          status: 'running',
          attempts,
          lease_token: crypto.randomUUID(),
          lease_until: new Date(Date.now() - 1000).toISOString(),
        })
        .eq('kind', kind)
        .select('id'),
    )

  test('el trabajo de un proceso muerto lo retoma otro al caducar su reserva', async () => {
    const kind = newKind()
    const attempts: number[] = []
    registerHandler(kind, async (_payload, job) => void attempts.push(job.attempt))
    await enqueue(kind, a.accountId, {}, { orderKey: 'chat' })
    await abandon(kind)
    await enqueue(kind, a.accountId, {}, { orderKey: 'chat' })

    expect(await drain(kind)).toMatchObject({ processed: 2 })
    expect(attempts).toEqual([2, 1])
  })

  test('el que tumba el proceso cada vez se abandona sin volver a ejecutarlo', async () => {
    const kind = newKind()
    const run = vi.fn(async () => {})
    registerHandler(kind, run, { maxAttempts: 3 })
    await enqueue(kind, a.accountId, {})
    await abandon(kind, 3)

    expect(await drain(kind)).toMatchObject({ processed: 0, failed: 1 })
    expect(run).not.toHaveBeenCalled()
  })

  test('mientras trabaja, la reserva se prolonga y nadie más lo toma', async () => {
    const kind = newKind()
    let runs = 0
    registerHandler(kind, async () => {
      runs += 1
      await pause(900)
    })
    await enqueue(kind, a.accountId, {})
    const first = drain(kind, { leaseMs: 300 })
    await pause(600)
    expect(await drain(kind, { leaseMs: 300 })).toMatchObject({ processed: 0 })
    expect(await first).toMatchObject({ processed: 1 })
    expect(runs).toBe(1)
  })
})

describe('orden y reparto', () => {
  test('un mismo hilo va de uno en uno y en orden, aunque drenen varios', async () => {
    const kind = newKind()
    const running = new Set<string>()
    const order: Record<string, number[]> = {}
    let overlaps = 0
    registerHandler<{ chat: string; n: number }>(
      kind,
      async ({ chat, n }) => {
        if (running.has(chat)) overlaps += 1
        running.add(chat)
        await pause(Math.random() * 20)
        ;(order[chat] ??= []).push(n)
        running.delete(chat)
      },
      { concurrency: 10, perAccount: 10 },
    )
    await enqueueMany(
      Array.from({ length: 24 }, (_, n) => ({
        kind,
        accountId: a.accountId,
        payload: { chat: `c${n % 3}`, n },
        orderKey: `c${n % 3}`,
      })),
    )

    await Promise.all([drain(kind), drain(kind), drain(kind)])

    expect(overlaps).toBe(0)
    for (const list of Object.values(order)) expect(list).toEqual([...list].sort((x, y) => x - y))
    expect(Object.values(order).flat()).toHaveLength(24)
  })

  test('una ráfaga de una empresa no pasa de su límite ni deja a otra esperando', async () => {
    const kind = newKind()
    const order: string[] = []
    const now: Record<string, number> = {}
    let peak = 0
    registerHandler(
      kind,
      async (_payload, job) => {
        order.push(job.accountId)
        now[job.accountId] = (now[job.accountId] ?? 0) + 1
        peak = Math.max(peak, now[job.accountId])
        await pause(40)
        now[job.accountId] -= 1
      },
      { concurrency: 3, perAccount: 2 },
    )
    await enqueueMany(Array.from({ length: 12 }, () => ({ kind, accountId: a.accountId, payload: {} })))
    await enqueue(kind, b.accountId, {})

    await drain(kind)

    expect(order).toHaveLength(13)
    expect(peak).toBe(2)
    expect(order.indexOf(b.accountId)).toBeLessThan(3)
  })
})

test('dice desde cuándo espera lo atrasado', async () => {
  const kind = newKind()
  registerHandler(kind, async () => {})
  await enqueue(kind, a.accountId, {})
  await makeDue(kind)
  const { oldestPendingAt } = await drainJobs({ kinds: ['ninguno'] })
  expect(Date.parse(oldestPendingAt!)).toBeLessThanOrEqual(Date.now() - 59_000)
})

test('el interruptor está apagado mientras nadie lo encienda', async () => {
  expect(await isQueueEnabled(a.accountId)).toBe(false)
  await must(admin.from('account_job_settings').upsert({ account_id: a.accountId, queue_enabled: true }).select())
  expect(await isQueueEnabled(a.accountId)).toBe(true)
  expect(await isQueueEnabled(b.accountId)).toBe(false)
})

test('ningún miembro lee ni escribe la cola', async () => {
  for (const { client } of Object.values(a.members)) {
    for (const table of ['background_jobs', 'account_job_settings']) {
      expect((await client.from(table).select('*')).error?.code).toBe('42501')
    }
    for (const [name, args] of [
      ['enqueue_background_jobs', { p_jobs: [] }],
      ['claim_background_job', { p_lanes: {} }],
      ['extend_background_job', { p_id: 1, p_token: crypto.randomUUID() }],
      ['finish_background_job', { p_id: 1, p_token: crypto.randomUUID(), p_outcome: 'done' }],
    ] as const) {
      expect((await client.rpc(name, args)).error?.code).toBe('42501')
    }
  }
})
