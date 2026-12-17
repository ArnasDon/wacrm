import type { Instrumentation } from 'next'

/** Runs once when the server starts, before it takes requests. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  // `next build` evaluates pages without the secrets of the installation.
  if (process.env.NEXT_PHASE === 'phase-production-build') return

  const { checkEnv } = await import('./lib/observability/env')
  const { log } = await import('./lib/observability/log')
  const { fatal, warnings } = checkEnv()
  for (const detail of warnings) log.warn('startup.env', { detail })
  if (fatal.length > 0) {
    for (const detail of fatal) log.error('startup.env', { detail })
    // Better no server than one that looks fine and rejects every message.
    if (process.env.NODE_ENV === 'production') process.exit(1)
    return
  }

  if (process.env.NODE_ENV === 'production') {
    const { startWatcher } = await import('./lib/observability/watcher')
    startWatcher()
  }
  log.event('startup.ready', { node: process.version })
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { log } = await import('./lib/observability/log')
  const { countError } = await import('./lib/observability/errors')
  const digest = error && typeof error === 'object' && 'digest' in error ? String(error.digest) : undefined
  log.error('request.failed', { method: request.method, route: context.routePath, kind: context.routeType, digest, error })
  countError('server')
}
