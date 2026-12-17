/**
 * Errors of the last minutes, counted in memory: enough to raise an alert.
 * What happened is in the log. On `globalThis` for the same reason as the log
 * context.
 */
const WINDOW_MS = 5 * 60_000
const MAX_KEPT = 1000

type Kind = 'browser' | 'server'
const store = globalThis as typeof globalThis & { __recentErrors?: Record<Kind, number[]> }
const seen = (store.__recentErrors ??= { browser: [], server: [] })

export function countError(kind: Kind, now = Date.now()) {
  seen[kind].push(now)
  if (seen[kind].length > MAX_KEPT) seen[kind].shift()
}

export function recentErrors(now = Date.now()): Record<Kind, number> {
  const count = (kind: Kind) => (seen[kind] = seen[kind].filter((at) => now - at < WINDOW_MS)).length
  return { browser: count('browser'), server: count('server') }
}
