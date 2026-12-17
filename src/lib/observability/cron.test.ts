import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc }) }))

import { withCron } from './cron'

const request = (secret?: string) =>
  new Request('http://localhost/api/x/cron', { headers: secret ? { 'x-cron-secret': secret } : {} })

beforeEach(() => {
  vi.stubEnv('AUTOMATION_CRON_SECRET', 'local-secret')
  rpc.mockResolvedValue({ error: null })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('withCron', () => {
  it('runs nothing without the secret', async () => {
    const job = vi.fn()
    expect((await withCron('x', job)(request())).status).toBe(401)
    expect((await withCron('x', job)(request('local-secrex'))).status).toBe(401)
    vi.stubEnv('AUTOMATION_CRON_SECRET', undefined)
    expect((await withCron('x', job)(request('local-secret'))).status).toBe(503)
    expect(job).not.toHaveBeenCalled()
  })

  it('answers 200 with the counts when everything worked', async () => {
    const response = await withCron('x', async () => ({ processed: 3, failed: 0, queued: 1 }))(request('local-secret'))
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ processed: 3, failed: 0, queued: 1 })
  })

  it('answers 500 when a single job failed, saying how many', async () => {
    const response = await withCron('x', async () => ({ processed: 3, failed: 1 }))(request('local-secret'))
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ processed: 3, failed: 1 })
  })

  it('answers 500 without the detail when the job throws', async () => {
    const response = await withCron('x', async () => { throw new Error('internal SQL detail') })(request('local-secret'))
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('SQL')
  })

  it('leaves a heartbeat for every run, good or bad', async () => {
    await withCron('x', async () => ({ processed: 2, oldestPendingAt: '2026-12-16T10:00:00Z' }))(request('local-secret'))
    await withCron('x', async () => { throw new Error('no') })(request('local-secret'))
    expect(rpc.mock.calls.map(([name, args]) => [name, args.p_name, args.p_ok, args.p_processed, args.p_oldest_pending_at])).toEqual([
      ['record_cron_run', 'x', true, 2, '2026-12-16T10:00:00Z'],
      ['record_cron_run', 'x', false, 0, null],
    ])
  })

  it('keeps the outcome when the heartbeat cannot be written', async () => {
    rpc.mockResolvedValue({ error: { code: 'PGRST202' } })
    expect((await withCron('x', async () => ({}))(request('local-secret'))).status).toBe(200)
    rpc.mockRejectedValue(new Error('offline'))
    expect((await withCron('x', async () => ({}))(request('local-secret'))).status).toBe(200)
  })
})
