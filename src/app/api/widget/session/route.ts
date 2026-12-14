import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
} from '@/lib/rate-limit'
import { jsonWithCors, openPreflightResponse } from '@/lib/widget/cors'
import { isOriginAllowed, requestOrigin } from '@/lib/widget/origin'
import {
  accountOwnerUserId,
  createVisitorSession,
  loadActiveWidgetByPublicId,
} from '@/lib/widget/sessions'

const WIDGET_SESSION_LIMIT = { limit: 30, windowMs: 60_000 }

export async function OPTIONS(request: Request) {
  return openPreflightResponse(request)
}

export async function POST(request: Request) {
  const ip = getClientIp(request)
  const limit = checkRateLimit(`widget-session:${ip}`, WIDGET_SESSION_LIMIT)
  if (!limit.success) return rateLimitResponse(limit)

  let body: { publicId?: string; visitorKey?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const publicId = typeof body.publicId === 'string' ? body.publicId.trim() : ''
  if (!publicId || publicId.length > 64) {
    return NextResponse.json({ error: 'publicId required' }, { status: 400 })
  }

  const db = supabaseAdmin()
  const widget = await loadActiveWidgetByPublicId(db, publicId)
  if (!widget) {
    return NextResponse.json({ error: 'Widget not found' }, { status: 404 })
  }

  const origin = requestOrigin(request)
  const allowLocalhost = process.env.NODE_ENV !== 'production'
  if (!isOriginAllowed(origin, widget.allowed_origins, { allowLocalhost })) {
    return jsonWithCors(
      request,
      widget.allowed_origins,
      { error: 'Origin not allowed' },
      { status: 403 },
      { allowLocalhost },
    )
  }

  const ownerUserId = await accountOwnerUserId(db, widget.account_id)
  if (!ownerUserId) {
    return jsonWithCors(
      request,
      widget.allowed_origins,
      { error: 'Account misconfigured' },
      { status: 500 },
      { allowLocalhost },
    )
  }

  try {
    const session = await createVisitorSession(db, widget, {
      origin,
      resumeVisitorKey: body.visitorKey,
      ownerUserId,
    })

    return jsonWithCors(
      request,
      widget.allowed_origins,
      {
        sessionToken: session.sessionToken,
        visitorKey: session.visitorKey,
        conversationId: session.conversationId,
        config: session.config,
        contactReady: session.contactReady,
        visitorName: session.visitorName,
      },
      { status: 200 },
      { allowLocalhost },
    )
  } catch (err) {
    console.error('[widget/session]', err)
    return jsonWithCors(
      request,
      widget.allowed_origins,
      { error: 'Failed to create session' },
      { status: 500 },
      { allowLocalhost },
    )
  }
}
