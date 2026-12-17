import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const rpc = vi.fn()
  return { rpc, admin: vi.fn(() => ({ rpc })), drain: vi.fn(), embed: vi.fn() }
})

vi.mock('@/lib/ai/summary', () => ({ runAiSummaryJobs: mocks.drain }))
vi.mock('@/lib/ai/knowledge', () => ({ embedPendingChunks: mocks.embed }))
vi.mock('@/lib/supabase/admin', () => ({
  // The heartbeat of `withCron` has its own tests.
  supabaseAdmin: () => {
    const { rpc } = mocks.admin()
    return { rpc: (name: string, ...args: unknown[]) =>
      name === 'record_cron_run' ? Promise.resolve({ error: null }) : rpc(name, ...args) }
  },
}))

import { GET } from './route'

function request(secret?: string) {
  return new Request('http://localhost/api/ai/summary/cron', {
    headers: secret === undefined ? undefined : { 'x-cron-secret': secret },
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.admin.mockReturnValue({ rpc: mocks.rpc })
  mocks.rpc.mockResolvedValue({ data: [], error: null })
  mocks.embed.mockResolvedValue(0)
  mocks.drain.mockResolvedValue({ claimed: 0, generated: 0, skipped: 0, retried: 0 })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('AI summary cron', () => {
  it('requires the configured cron secret before contacting Supabase', async () => {
    vi.stubEnv('AUTOMATION_CRON_SECRET', undefined)
    expect((await GET(request())).status).toBe(503)
    vi.stubEnv('AUTOMATION_CRON_SECRET', 'local-secret')
    expect((await GET(request())).status).toBe(401)
    expect((await GET(request('wrong'))).status).toBe(401)
    expect((await GET(request('local-secrex'))).status).toBe(401)
    expect(mocks.admin).not.toHaveBeenCalled()
  })

  it('enqueues due batches and runs the shared queue', async () => {
    vi.stubEnv('AUTOMATION_CRON_SECRET', 'local-secret')
    mocks.rpc.mockResolvedValueOnce({ data: [{ scanned: 4, queued: 4 }], error: null })
    mocks.drain.mockResolvedValue({ claimed: 3, generated: 2, skipped: 1, retried: 0 })

    const response = await GET(request('local-secret'))

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({
      batches: 1, queued: 4, claimed: 3, generated: 2, skipped: 1, retried: 0, embedded: 0,
      processed: 3, failed: 0,
    })
    expect(mocks.rpc).toHaveBeenCalledTimes(3)
    expect(mocks.rpc).toHaveBeenCalledWith('enqueue_due_ai_summary_jobs')
    expect(mocks.drain).toHaveBeenCalledWith({ rpc: expect.any(Function) }, { limit: 20 })
  })

  it('runs accepted close work even when no daily scan is due', async () => {
    vi.stubEnv('AUTOMATION_CRON_SECRET', 'local-secret')
    const response = await GET(request('local-secret'))
    expect(response.status).toBe(200)
    expect(mocks.drain).toHaveBeenCalledOnce()
  })

  it('reports the summaries even when the pending vectors cannot be completed', async () => {
    vi.stubEnv('AUTOMATION_CRON_SECRET', 'local-secret')
    const logged = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.embed.mockRejectedValue(new Error('provider text'))
    const response = await GET(request('local-secret'))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ embedded: 0 })
    expect(JSON.stringify(logged.mock.calls)).not.toContain('provider text')
  })

  it('answers 500 when no summary could be generated or the memory was not purged', async () => {
    vi.stubEnv('AUTOMATION_CRON_SECRET', 'local-secret')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.drain.mockResolvedValue({ claimed: 2, generated: 0, skipped: 0, retried: 2 })
    expect((await GET(request('local-secret'))).status).toBe(500)
    mocks.drain.mockResolvedValue({ claimed: 2, generated: 1, skipped: 0, retried: 1 })
    expect((await GET(request('local-secret'))).status).toBe(200)
    mocks.rpc.mockImplementation(async (name: string) =>
      name === 'prune_expired_ai_memory' ? { data: null, error: { code: '57014' } } : { data: [], error: null })
    expect((await GET(request('local-secret'))).status).toBe(500)
  })

  it('bounds overlapping enqueue work and leaves the cursor for the next tick', async () => {
    vi.stubEnv('AUTOMATION_CRON_SECRET', 'local-secret')
    mocks.rpc.mockResolvedValue({ data: [{ scanned: 200, queued: 200 }], error: null })
    const response = await GET(request('local-secret'))
    expect(await response.json()).toMatchObject({ batches: 4, queued: 800 })
    expect(mocks.rpc).toHaveBeenCalledTimes(5)
  })

  it('reports an internal error without returning database details', async () => {
    vi.stubEnv('AUTOMATION_CRON_SECRET', 'local-secret')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'internal SQL detail' } })
    const response = await GET(request('local-secret'))
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'Job failed' })
  })
})
