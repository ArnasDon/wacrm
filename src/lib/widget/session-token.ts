import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import type { WidgetSessionClaims } from './types'

function signingKey(): Buffer {
  const hex = process.env.ENCRYPTION_KEY
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('ENCRYPTION_KEY must be 64 hex chars for widget sessions')
  }
  return Buffer.from(hex, 'hex')
}

function b64url(buf: Buffer | string): string {
  const b = typeof buf === 'string' ? Buffer.from(buf, 'utf8') : buf
  return b
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

function fromB64url(s: string): Buffer {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4))
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + pad
  return Buffer.from(b64, 'base64')
}

export function hashToken(token: string): string {
  return createHmac('sha256', signingKey()).update(token).digest('hex')
}

export function mintVisitorToken(): string {
  return b64url(randomBytes(32))
}

export function signSessionClaims(
  claims: WidgetSessionClaims,
): string {
  const payload = b64url(JSON.stringify(claims))
  const sig = createHmac('sha256', signingKey())
    .update(payload)
    .digest()
  return `${payload}.${b64url(sig)}`
}

export function verifySessionClaims(
  token: string,
): WidgetSessionClaims | null {
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [payload, sig] = parts
  if (!payload || !sig) return null

  const expected = createHmac('sha256', signingKey()).update(payload).digest()
  let provided: Buffer
  try {
    provided = fromB64url(sig)
  } catch {
    return null
  }
  if (expected.length !== provided.length) return null
  if (!timingSafeEqual(expected, provided)) return null

  try {
    const claims = JSON.parse(fromB64url(payload).toString('utf8')) as WidgetSessionClaims
    if (
      typeof claims.sid !== 'string' ||
      typeof claims.wid !== 'string' ||
      typeof claims.aid !== 'string' ||
      typeof claims.cid !== 'string' ||
      typeof claims.exp !== 'number'
    ) {
      return null
    }
    if (claims.exp * 1000 <= Date.now()) return null
    return claims
  } catch {
    return null
  }
}

export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7 // 7 days
export const WHATSAPP_LINK_TTL_SECONDS = 60 * 60 * 24 // 24 hours
