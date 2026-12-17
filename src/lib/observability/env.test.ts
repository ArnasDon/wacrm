import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkEnv } from './env'

const complete = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  META_APP_SECRET: 'meta',
  AUTOMATION_CRON_SECRET: 'cron',
}

describe('checkEnv (OPS-008, SUP-005)', () => {
  it('accepts a complete installation', () => {
    expect(checkEnv(complete)).toEqual({ fatal: [], warnings: [] })
  })

  it.each(['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'ENCRYPTION_KEY'])(
    'does not start without %s, and names it',
    (name) => {
      for (const value of [undefined, '', '  ']) {
        expect(checkEnv({ ...complete, [name]: value }).fatal).toEqual([`${name}: missing`])
      }
    },
  )

  it.each(['META_APP_SECRET', 'AUTOMATION_CRON_SECRET'])('only warns without %s', (name) => {
    const { fatal, warnings } = checkEnv({ ...complete, [name]: '' })
    expect(fatal).toEqual([])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain(name)
  })

  it('warns about a feature left half configured, not about one left out', () => {
    expect(checkEnv({ ...complete, CALL_TURN_URL: 'turns:x' }).warnings[0]).toContain('CALL_TURN_SHARED_SECRET')
    expect(checkEnv({ ...complete, VAPID_PUBLIC_KEY: 'x', VAPID_PRIVATE_KEY: 'y', VAPID_SUBJECT: 'z' }).warnings).toEqual([])
  })

  it('refuses a key that is not 32 bytes and never repeats it', () => {
    const { fatal } = checkEnv({ ...complete, ENCRYPTION_KEY: 'abc123' })
    expect(fatal).toHaveLength(1)
    expect(fatal[0]).not.toContain('abc123')
  })

  it('refuses the keys published as examples, except against a local database', () => {
    const seed = /ENCRYPTION_KEY=([0-9a-f]{64})/.exec(readFileSync(join(process.cwd(), 'supabase/seed.sql'), 'utf8'))![1]
    for (const key of [seed, seed.toUpperCase(), '0'.repeat(64)]) {
      expect(checkEnv({ ...complete, ENCRYPTION_KEY: key }).fatal).toHaveLength(1)
      expect(checkEnv({ ...complete, ENCRYPTION_KEY: key, NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321' }).fatal).toEqual([])
    }
  })

  it('refuses the placeholders of .env.local.example', () => {
    const example = Object.fromEntries(
      [...readFileSync(join(process.cwd(), '.env.local.example'), 'utf8').matchAll(/^([A-Z_]+)=(.*)$/gm)].map(([, k, v]) => [k, v]),
    )
    expect(checkEnv(example).fatal).toHaveLength(4)
  })
})
