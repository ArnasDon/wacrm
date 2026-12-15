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
  insertVisitorMessage,
  listConversationMessages,
  sanitizeVisitorText,
} from '@/lib/widget/messages'
import { accountHasAgentOnline } from '@/lib/widget/agents-online'
import { scheduleWebsiteInboundDispatch } from '@/lib/widget/inbound-dispatch'
import { resolveSession } from '@/lib/widget/sessions'

const WIDGET_MSG_LIMIT = { limit: 60, windowMs: 60_000 }

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, 2000) : null
}

function sessionFromRequest(request: Request): string | null {
  const header = request.headers.get('x-widget-session')
  if (header?.trim()) return header.trim()
  const auth = request.headers.get('authorization')
  if (auth?.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim() || null
  }
  return null
}

export async function OPTIONS(request: Request) {
  return openPreflightResponse(request)
}

export async function GET(request: Request) {
  const ip = getClientIp(request)
  const limit = checkRateLimit(`widget-msg-get:${ip}`, WIDGET_MSG_LIMIT)
  if (!limit.success) return rateLimitResponse(limit)

  const token = sessionFromRequest(request)
  if (!token) {
    return NextResponse.json({ error: 'Session required' }, { status: 401 })
  }

  const db = supabaseAdmin()
  const session = await resolveSession(db, token)
  if (!session) {
    return NextResponse.json({ error: 'Invalid or expired session' }, { status: 401 })
  }

  const allowLocalhost = process.env.NODE_ENV !== 'production'
  const origin = requestOrigin(request)
  if (
    !isOriginAllowed(origin, session.widget.allowed_origins, { allowLocalhost })
  ) {
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { error: 'Origin not allowed' },
      { status: 403 },
      { allowLocalhost },
    )
  }

  const url = new URL(request.url)
  const after = url.searchParams.get('after')
  try {
    const messages = await listConversationMessages(db, session.conversationId, {
      after,
      since: session.sessionCreatedAt,
    })
    // Refresh agent presence on the same poll cadence as messages —
    // avoids a separate endpoint while keeping online/offline current.
    const agentsOnline = await accountHasAgentOnline(
      db,
      session.accountId,
    ).catch(() => false)
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { messages, agentsOnline },
      { status: 200 },
      { allowLocalhost },
    )
  } catch (err) {
    console.error('[widget/messages GET]', err)
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { error: 'Failed to load messages' },
      { status: 500 },
      { allowLocalhost },
    )
  }
}

export async function POST(request: Request) {
  const ip = getClientIp(request)
  const limit = checkRateLimit(`widget-msg-post:${ip}`, WIDGET_MSG_LIMIT)
  if (!limit.success) return rateLimitResponse(limit)

  const token = sessionFromRequest(request)
  if (!token) {
    return NextResponse.json({ error: 'Session required' }, { status: 401 })
  }

  const db = supabaseAdmin()
  const session = await resolveSession(db, token)
  if (!session) {
    return NextResponse.json({ error: 'Invalid or expired session' }, { status: 401 })
  }

  const allowLocalhost = process.env.NODE_ENV !== 'production'
  const origin = requestOrigin(request)
  if (
    !isOriginAllowed(origin, session.widget.allowed_origins, { allowLocalhost })
  ) {
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { error: 'Origin not allowed' },
      { status: 403 },
      { allowLocalhost },
    )
  }

  let body: {
    text?: unknown
    attribution?: Record<string, unknown> | null
  }
  try {
    body = await request.json()
  } catch {
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { error: 'Invalid JSON' },
      { status: 400 },
      { allowLocalhost },
    )
  }

  const text = sanitizeVisitorText(body.text)
  if (!text) {
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { error: 'text required (max 4000 chars)' },
      { status: 400 },
      { allowLocalhost },
    )
  }

  try {
    const message = await insertVisitorMessage(db, {
      conversationId: session.conversationId,
      accountId: session.accountId,
      text,
    })

    const { data: sessionRow } = await db
      .from('website_visitor_sessions')
      .select('contact_id')
      .eq('id', session.sessionId)
      .maybeSingle()

    if (sessionRow?.contact_id) {
      const attr = body.attribution && typeof body.attribution === 'object'
        ? body.attribution
        : null
      scheduleWebsiteInboundDispatch({
        accountId: session.accountId,
        conversationId: session.conversationId,
        contactId: sessionRow.contact_id,
        text,
        widget: session.widget,
        attribution: attr
          ? {
              utmSource: str(attr.utm_source ?? attr.utmSource),
              utmMedium: str(attr.utm_medium ?? attr.utmMedium),
              utmCampaign: str(attr.utm_campaign ?? attr.utmCampaign),
              utmContent: str(attr.utm_content ?? attr.utmContent),
              utmTerm: str(attr.utm_term ?? attr.utmTerm),
              landingPage: str(attr.landing_page ?? attr.landingPage),
              referrer: str(attr.referrer),
              gclid: str(attr.gclid),
              fbclid: str(attr.fbclid),
              msclkid: str(attr.msclkid),
              marketingPlatform: str(attr.marketing_platform ?? attr.marketingPlatform),
            }
          : null,
      })
    }

    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { message },
      { status: 201 },
      { allowLocalhost },
    )
  } catch (err) {
    console.error('[widget/messages POST]', err)
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { error: 'Failed to send message' },
      { status: 500 },
      { allowLocalhost },
    )
  }
}
