import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  outcome: { error: null } as { error: unknown } | Error,
}))

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => {},
}))

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => {
    const builder = {
      select: () => builder,
      limit: () => builder,
      abortSignal: () =>
        db.outcome instanceof Error ? Promise.reject(db.outcome) : Promise.resolve(db.outcome),
    }
    return { from: () => builder }
  },
}))

async function callHealth() {
  vi.resetModules()
  const { GET } = await import('./route')
  return GET()
}

beforeEach(() => {
  db.outcome = { error: null }
})

describe('GET /api/health', () => {
  it('returns 200 with the version when the database answers', async () => {
    const res = await callHealth()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.json()
    expect(body).toEqual({
      status: 'ok',
      version: expect.stringMatching(/^\d+\.\d+\.\d+/),
      checks: { database: 'ok' },
    })
  })

  it('returns 503 when the database query fails', async () => {
    db.outcome = {
      error: { message: 'password authentication failed for user "postgres"', code: '28P01' },
    }
    const res = await callHealth()
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.status).toBe('degraded')
    expect(body.checks).toEqual({ database: 'unreachable' })
  })

  it('never echoes the database error text', async () => {
    db.outcome = new Error('connect ECONNREFUSED 10.0.0.5:5432 key=secret-service-role')
    const res = await callHealth()
    expect(res.status).toBe(503)
    const text = await res.text()
    expect(text).not.toMatch(/ECONNREFUSED|10\.0\.0\.5|secret|5432/)
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['checks', 'status', 'version'])
  })
})
