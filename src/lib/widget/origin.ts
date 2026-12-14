/**
 * Validate that a request Origin/Referer is allowed to use a widget.
 * Public widget IDs are not secrets — origin allow-listing is the gate.
 */

export function normalizeOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return `${u.protocol}//${u.host}`.toLowerCase()
  } catch {
    return null
  }
}

export function requestOrigin(request: Request): string | null {
  const fromOrigin = normalizeOrigin(request.headers.get('origin'))
  if (fromOrigin) return fromOrigin
  return normalizeOrigin(request.headers.get('referer'))
}

/** Exact match against configured origins. Empty allow-list rejects all
 *  embed origins except same-origin preview (handled by caller). */
export function isOriginAllowed(
  origin: string | null,
  allowed: string[],
  opts?: { allowLocalhost?: boolean },
): boolean {
  if (!origin) return false
  const normalizedAllowed = allowed
    .map((o) => normalizeOrigin(o))
    .filter((o): o is string => !!o)

  if (normalizedAllowed.includes(origin)) return true

  if (opts?.allowLocalhost) {
    try {
      const host = new URL(origin).hostname
      if (host === 'localhost' || host === '127.0.0.1') return true
    } catch {
      /* ignore */
    }
  }

  return false
}
