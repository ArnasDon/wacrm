// ============================================================
// Shared check for the scheduled endpoints (/api/*/cron).
//
// Two callers are supported:
//   * Vercel Cron — sends `Authorization: Bearer <CRON_SECRET>`, where
//     CRON_SECRET is an environment variable of the Vercel project.
//   * Any other scheduler (cron-job.org, crontab + curl, Docker) — sends
//     the secret in the `x-cron-secret` header.
//
// The secret is AUTOMATION_CRON_SECRET; CRON_SECRET (Vercel's name) is
// accepted too, so a Vercel project can set either or both.
// ============================================================

import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  // The length pre-check is required by timingSafeEqual and leaks only
  // the length, which isn't sensitive.
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

/** The secret the caller sent, from either header; '' when none. */
export function suppliedCronSecret(request: Request): string {
  const header = request.headers.get('x-cron-secret')
  if (header) return header
  const auth = request.headers.get('authorization') ?? ''
  const match = /^Bearer\s+(.+)$/i.exec(auth)
  return match ? match[1].trim() : ''
}

/**
 * Null when the request may run the job; otherwise the response to
 * return (503 when no secret is configured, 401 when it doesn't match).
 */
export function cronAuthFailure(request: Request): NextResponse | null {
  const expected = [process.env.AUTOMATION_CRON_SECRET, process.env.CRON_SECRET].filter(
    (s): s is string => typeof s === 'string' && s.length > 0,
  )
  if (expected.length === 0) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  const supplied = suppliedCronSecret(request)
  // Compare against every configured secret (no early exit), so timing
  // doesn't reveal which one matched.
  let ok = false
  for (const secret of expected) {
    if (supplied && safeEqual(supplied, secret)) ok = true
  }
  return ok ? null : NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}
