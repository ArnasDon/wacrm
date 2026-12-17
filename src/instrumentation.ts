import type { Instrumentation } from 'next'

/** Runs once when the server starts, before it takes requests. */
export async function register() {
  // `next build` evaluates pages without the secrets of the installation.
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    const { startUp } = await import('./lib/observability/startup')
    startUp()
  }
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { log } = await import('./lib/observability/log')
    const { countError } = await import('./lib/observability/errors')
    const digest = error && typeof error === 'object' && 'digest' in error ? String(error.digest) : undefined
    log.error('request.failed', { method: request.method, route: context.routePath, kind: context.routeType, digest, error })
    countError('server')
  }
}
