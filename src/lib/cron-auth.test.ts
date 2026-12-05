import { afterEach, describe, expect, it } from 'vitest'

import { cronAuthFailure, suppliedCronSecret } from './cron-auth'

const req = (headers: Record<string, string> = {}) =>
  new Request('http://x/api/billing/cron', { headers })

const saved = { a: process.env.AUTOMATION_CRON_SECRET, c: process.env.CRON_SECRET }
afterEach(() => {
  process.env.AUTOMATION_CRON_SECRET = saved.a
  process.env.CRON_SECRET = saved.c
  if (saved.a === undefined) delete process.env.AUTOMATION_CRON_SECRET
  if (saved.c === undefined) delete process.env.CRON_SECRET
})

describe('suppliedCronSecret', () => {
  it('reads x-cron-secret, then a Bearer token', () => {
    expect(suppliedCronSecret(req({ 'x-cron-secret': 'abc' }))).toBe('abc')
    expect(suppliedCronSecret(req({ authorization: 'Bearer  xyz ' }))).toBe('xyz')
    expect(suppliedCronSecret(req({ authorization: 'Basic xyz' }))).toBe('')
    expect(suppliedCronSecret(req())).toBe('')
  })
})

describe('cronAuthFailure', () => {
  it('503s when no secret is configured', () => {
    delete process.env.AUTOMATION_CRON_SECRET
    delete process.env.CRON_SECRET
    expect(cronAuthFailure(req({ 'x-cron-secret': 'anything' }))?.status).toBe(503)
  })

  it('accepts AUTOMATION_CRON_SECRET in either header', () => {
    process.env.AUTOMATION_CRON_SECRET = 's3cret'
    delete process.env.CRON_SECRET
    expect(cronAuthFailure(req({ 'x-cron-secret': 's3cret' }))).toBeNull()
    expect(cronAuthFailure(req({ authorization: 'Bearer s3cret' }))).toBeNull()
  })

  it("accepts Vercel's CRON_SECRET on its own", () => {
    delete process.env.AUTOMATION_CRON_SECRET
    process.env.CRON_SECRET = 'vercel-secret'
    expect(cronAuthFailure(req({ authorization: 'Bearer vercel-secret' }))).toBeNull()
  })

  it('401s on a wrong or missing secret', () => {
    process.env.AUTOMATION_CRON_SECRET = 's3cret'
    process.env.CRON_SECRET = 'other'
    expect(cronAuthFailure(req({ 'x-cron-secret': 'nope' }))?.status).toBe(401)
    expect(cronAuthFailure(req({ authorization: 'Bearer s3cre' }))?.status).toBe(401)
    expect(cronAuthFailure(req())?.status).toBe(401)
  })
})
