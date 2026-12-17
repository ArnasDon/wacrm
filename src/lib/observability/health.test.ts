import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CRONS } from './crons'
import { evaluate, type Health, type Snapshot } from './health'
import { compareSchema, repositoryMigrations } from './schema'
import { createWatcher } from './watcher'

const NOW = '2026-12-16T12:00:00.000Z'
const ago = (minutes: number) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString()
const beat = (name: string, extra = {}) => ({
  name, last_run_at: ago(0), last_ok_at: ago(0), consecutive_failures: 0, processed: 0, failed: 0, oldest_pending_at: null, ...extra,
})
const healthy = (changes: Record<string, object> = {}): Snapshot => ({
  now: NOW,
  schema: repositoryMigrations()!,
  crons: CRONS.map(({ name }) => beat(name, changes[name])),
  compat_bridge_open: false,
  waits_due: { count: 0, oldest: null },
  summaries_due: { count: 0, oldest: null },
})
const codes = (snapshot: Snapshot, options = {}) =>
  evaluate(snapshot, { uptimeMinutes: 10_000, ...options }).alerts.map(({ code }) => code)

describe('state of the installation', () => {
  it('raises nothing when everything runs', () => {
    expect(evaluate(healthy(), { uptimeMinutes: 1 })).toMatchObject({ ready: true, alerts: [], notices: [] })
  })

  it('raises an alert when a minute job stops, within five minutes', () => {
    expect(codes(healthy({ calls: { last_run_at: ago(3) } }))).toEqual([])
    expect(codes(healthy({ calls: { last_run_at: ago(4) } }))).toEqual(['cron_stopped:calls'])
  })

  it('a job that never ran counts once its turn has passed', () => {
    const snapshot = { ...healthy(), crons: healthy().crons.filter(({ name }) => name !== 'flows') }
    expect(codes(snapshot, { uptimeMinutes: 2 })).toEqual([])
    expect(codes(snapshot, { uptimeMinutes: 15 })).toEqual(['cron_stopped:flows'])
  })

  it('the backup is watched from its first report on', () => {
    const unknown = { ...healthy(), crons: healthy().crons.filter(({ name }) => name !== 'backup') }
    const health = evaluate(unknown, { uptimeMinutes: 10_000 })
    expect(health.alerts).toEqual([])
    expect(health.notices.map(({ code }) => code)).toEqual(['never_reported:backup'])
    expect(codes(healthy({ backup: { last_run_at: ago(25 * 60) } }))).toEqual([])
    expect(codes(healthy({ backup: { last_run_at: ago(27 * 60) } }))).toEqual(['cron_stopped:backup'])
  })

  it('tells a job that runs and fails from one that does not run', () => {
    expect(codes(healthy({ automations: { consecutive_failures: 2 } }))).toEqual([])
    expect(codes(healthy({ automations: { consecutive_failures: 3 } }))).toEqual(['cron_failing:automations'])
    expect(codes(healthy({ 'ads-sync': { consecutive_failures: 1 } }))).toEqual(['cron_failing:ads-sync'])
  })

  it('notices work that waits although the job runs', () => {
    expect(codes({ ...healthy(), waits_due: { count: 4, oldest: ago(6) } })).toEqual(['queue_stuck:automations'])
    expect(codes(healthy({ jobs: { oldest_pending_at: ago(9) } }))).toEqual(['queue_stuck:jobs'])
  })

  it('says that the bridge of the previous version is still open, without failing', () => {
    const health = evaluate({ ...healthy(), compat_bridge_open: true }, { uptimeMinutes: 1 })
    expect(health.ready).toBe(true)
    expect(health.notices.map(({ code }) => code)).toEqual(['compat_bridge_open'])
  })
})

describe('expected schema (OPS-005)', () => {
  it('comes from the migrations of the repository', () => {
    expect(repositoryMigrations()).toContain('081')
    expect(compareSchema(repositoryMigrations()!)).toMatchObject({ missing: [], expected: repositoryMigrations()!.at(-1) })
  })

  it('a deployment against a schema at 068 is not ready', () => {
    const health = evaluate({ ...healthy(), schema: ['054', '068'] }, { uptimeMinutes: 1 })
    expect(health.ready).toBe(false)
    expect(health.schema?.missing).toContain('070')
  })

  it('what is applied after deploying is reported without holding it back', () => {
    const schema = repositoryMigrations()!.filter((version) => version !== '074')
    const health = evaluate({ ...healthy(), schema }, { uptimeMinutes: 1 })
    expect(health.ready).toBe(true)
    expect(health.notices.map(({ code }) => code)).toEqual(['schema_pending'])
  })

  it('old migrations may be applied and not registered', () => {
    expect(compareSchema(['070'], ['023', '069', '070']).missing).toEqual([])
  })

  it('without the files it does not invent a problem', () => {
    expect(compareSchema(['081'], null)).toMatchObject({ expected: null, missing: [] })
  })
})

describe('watcher', () => {
  let state: Pick<Health, 'alerts' | 'notices'>
  const post = vi.fn(async () => {})
  const MINUTE = 60_000
  const stopped = { code: 'cron_stopped:calls', detail: 'last run 4 minutes ago' }

  beforeEach(() => {
    state = { alerts: [], notices: [] }
    for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('reports once, repeats after an hour and says when it is over', async () => {
    const look = createWatcher(async () => state as Health, post)
    await look(0)
    expect(post).not.toHaveBeenCalled()

    state = { alerts: [stopped], notices: [] }
    await look(MINUTE)
    await look(2 * MINUTE)
    expect(post.mock.calls).toEqual([[['ALERTA cron_stopped:calls: last run 4 minutes ago']]])

    await look(61 * MINUTE)
    expect(post).toHaveBeenCalledTimes(2)

    state = { alerts: [], notices: [] }
    await look(62 * MINUTE)
    expect(post).toHaveBeenLastCalledWith(['Resuelto cron_stopped:calls'])
  })

  it('writes the notices once a day and does not post them', async () => {
    const warn = vi.mocked(console.warn)
    state = { alerts: [], notices: [{ code: 'compat_bridge_open', detail: 'x' }] }
    const look = createWatcher(async () => state as Health, post)
    for (const hour of [0, 1, 23]) await look(hour * 60 * MINUTE)
    expect(warn).toHaveBeenCalledTimes(1)
    await look(24 * 60 * MINUTE)
    expect(warn).toHaveBeenCalledTimes(2)
    expect(post).not.toHaveBeenCalled()
  })
})
