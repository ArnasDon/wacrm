'use client'

import { useEffect } from 'react'

// Browser side of /api/health/client-error. Nothing here may throw: it runs
// when something already went wrong.

const MAX_REPORTS = 5
const sent = new Set<string>()

/** `screen`: an error boundary replaced what the person was looking at. */
export function reportClientError(kind: 'screen' | 'script', error: unknown) {
  try {
    const { name, message, digest, stack } =
      error && typeof error === 'object' ? (error as Record<string, unknown>) : { message: String(error) }
    const key = `${kind}:${String(digest ?? message)}`
    if (sent.has(key) || sent.size >= MAX_REPORTS) return
    sent.add(key)
    const body = JSON.stringify({
      kind, digest,
      name: String(name ?? '').slice(0, 60),
      message: String(message ?? '').slice(0, 300),
      stack: String(stack ?? '').slice(0, 1_500),
      path: window.location.pathname.slice(0, 200),
    })
    // `keepalive`: the page may be on its way out.
    void fetch('/api/health/client-error', { method: 'POST', body, keepalive: true }).catch(() => {})
  } catch {
    // Nothing else to do with it.
  }
}

/** Reports what no component caught, while the caller is mounted. */
export function useClientErrorReports() {
  useEffect(() => {
    const onError = (event: ErrorEvent) => reportClientError('script', event.error ?? event.message)
    const onRejection = (event: PromiseRejectionEvent) => reportClientError('script', event.reason)
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    return () => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [])
}
