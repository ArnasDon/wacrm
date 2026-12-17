import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { withCron } from './cron'

const request = (secret?: string) =>
  new Request('http://localhost/api/x/cron', { headers: secret ? { 'x-cron-secret': secret } : {} })

beforeEach(() => {
  vi.stubEnv('AUTOMATION_CRON_SECRET', 'local-secret')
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
})
