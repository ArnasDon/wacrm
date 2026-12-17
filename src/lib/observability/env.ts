import { createHash } from 'node:crypto'

/**
 * What the server needs to start (OPS-008, SUP-005).
 *
 * `fatal` holds only what would leave the app looking healthy while it
 * rejects every message or cannot read a credential. Everything else is a
 * feature that stays off, and a warning. Texts name variables, never values.
 */
export interface EnvReport {
  fatal: string[]
  warnings: string[]
}

type Env = Record<string, string | undefined>

// SHA-256 of keys published as examples in this repository or its history.
const PUBLIC_KEYS = new Set([
  '2a8abfa8cb9906290437854193ca6bca41d4d4e26d1d454bd66a35158095e737',
  '96edf845c31e67f1e184619c0d5f0e07d6a314b15479dc26f79c17af72b8046a',
  '60e05bd1b195af2f94112fa7197a5c88289058840ce7c6df9693756bc6250f55',
])

const isPlaceholder = (value: string) => /^your-|your-project\.supabase\.co/.test(value)

function isLocal(url: string): boolean {
  try {
    const { hostname } = new URL(url)
    return ['localhost', '127.0.0.1', '[::1]', 'host.docker.internal'].includes(hostname)
  } catch {
    return false
  }
}

/**
 * The public ones written in full: the build replaces them with their value,
 * so an installation that only defines them while building still passes.
 */
const serverEnv = (): Env => ({
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
})

export function checkEnv(env: Env = serverEnv()): EnvReport {
  const fatal: string[] = []
  const warnings: string[] = []
  const value = (name: string) => env[name]?.trim() ?? ''

  for (const name of ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'ENCRYPTION_KEY']) {
    if (!value(name)) fatal.push(`${name}: missing`)
    else if (isPlaceholder(value(name))) fatal.push(`${name}: still has the example value`)
  }

  const url = value('NEXT_PUBLIC_SUPABASE_URL')
  if (url && !/^https?:\/\/[^/]+/.test(url)) fatal.push('NEXT_PUBLIC_SUPABASE_URL: not a URL')

  const key = value('ENCRYPTION_KEY')
  if (key && !isPlaceholder(key)) {
    if (!/^[0-9a-f]{64}$/i.test(key)) fatal.push('ENCRYPTION_KEY: must be 64 hexadecimal characters')
    // The seed and the tests use one of them, always against a local database.
    else if (!isLocal(url) && PUBLIC_KEYS.has(createHash('sha256').update(key.toLowerCase()).digest('hex'))) {
      fatal.push('ENCRYPTION_KEY: is a published example; see docs/operations/arranque-y-salud.md')
    }
  }

  if (!value('AUTOMATION_CRON_SECRET')) {
    warnings.push('AUTOMATION_CRON_SECRET: missing; no scheduled job can run (waits, queue, calls, summaries)')
  }
  if (!value('META_APP_SECRET')) {
    warnings.push('META_APP_SECRET: missing; only companies with their own Meta app receive messages')
  }
  for (const [feature, names] of [
    ['browser notifications', ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']],
    ['the call relay', ['CALL_TURN_URL', 'CALL_TURN_SHARED_SECRET']],
  ] as const) {
    const missing = names.filter((name) => !value(name))
    if (missing.length > 0 && missing.length < names.length) {
      warnings.push(`${missing.join(', ')}: missing; ${feature} stays off`)
    }
  }
  if (value('E2E_PROVIDER_MOCKS') === '1' && !isLocal(url)) {
    warnings.push('E2E_PROVIDER_MOCKS: is on; it is only for tests')
  }
  return { fatal, warnings }
}
