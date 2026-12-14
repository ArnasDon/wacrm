import { NextResponse } from 'next/server'
import { randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
} from '@/lib/rate-limit'
import { jsonWithCors, openPreflightResponse } from '@/lib/widget/cors'
import { isOriginAllowed, requestOrigin } from '@/lib/widget/origin'
import { resolveSession } from '@/lib/widget/sessions'
import {
  WHATSAPP_LINK_TTL_SECONDS,
  hashToken,
} from '@/lib/widget/session-token'

const LIMIT = { limit: 20, windowMs: 60_000 }

export async function OPTIONS(request: Request) {
  return openPreflightResponse(request)
}

/**
 * Mint an opaque continue-on-WhatsApp correlation reference.
 * Linking only happens after the visitor sends that reference from
 * WhatsApp (claim path is separate / future webhook hook). A link
 * click alone does NOT create a WhatsApp lead.
 */
export async function POST(request: Request) {
  const ip = getClientIp(request)
  const limit = checkRateLimit(`widget-wa-link:${ip}`, LIMIT)
  if (!limit.success) return rateLimitResponse(limit)

  const token =
    request.headers.get('x-widget-session')?.trim() ||
    (request.headers.get('authorization')?.toLowerCase().startsWith('bearer ')
      ? request.headers.get('authorization')!.slice(7).trim()
      : null)
  if (!token) {
    return NextResponse.json({ error: 'Session required' }, { status: 401 })
  }

  const db = supabaseAdmin()
  const session = await resolveSession(db, token)
  if (!session) {
    return NextResponse.json({ error: 'Invalid or expired session' }, { status: 401 })
  }

  const allowLocalhost = process.env.NODE_ENV !== 'production'
  if (
    !isOriginAllowed(requestOrigin(request), session.widget.allowed_origins, {
      allowLocalhost,
    })
  ) {
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { error: 'Origin not allowed' },
      { status: 403 },
      { allowLocalhost },
    )
  }

  if (!session.widget.continue_whatsapp_enabled) {
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { error: 'Continue on WhatsApp is disabled' },
      { status: 400 },
      { allowLocalhost },
    )
  }

  const raw = `dcwa_${randomBytes(18).toString('hex')}`
  const expiresAt = new Date(Date.now() + WHATSAPP_LINK_TTL_SECONDS * 1000)

  const { error } = await db.from('website_whatsapp_links').insert({
    account_id: session.accountId,
    conversation_id: session.conversationId,
    widget_id: session.widgetId,
    token_hash: hashToken(raw),
    expires_at: expiresAt.toISOString(),
  })

  if (error) {
    console.error('[widget/continue-whatsapp]', error)
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { error: 'Failed to create link' },
      { status: 500 },
      { allowLocalhost },
    )
  }

  // Prefill message for wa.me — claiming requires inbound WA with this ref.
  const prefill = `Continue my website chat: ${raw}`

  return jsonWithCors(
    request,
    session.widget.allowed_origins,
    {
      reference: raw,
      expiresAt: expiresAt.toISOString(),
      prefillMessage: prefill,
      note: 'Linking completes only after WhatsApp receives this reference; a click alone does not create a lead.',
    },
    { status: 201 },
    { allowLocalhost },
  )
}
