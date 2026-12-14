import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
} from '@/lib/rate-limit'
import {
  recordWebsiteFormTouch,
  upsertEnquiryFromCapture,
} from '@/lib/enquiries/upsert'
import { jsonWithCors, openPreflightResponse } from '@/lib/widget/cors'
import {
  extractPurposeFromText,
  leadGateContinueAfterForm,
} from '@/lib/widget/lead-gate'
import { isOriginAllowed, requestOrigin } from '@/lib/widget/origin'
import { resolveContactFromForm } from '@/lib/widget/resolve-contact-from-form'
import { resolveSession } from '@/lib/widget/sessions'

const LIMIT = { limit: 30, windowMs: 60_000 }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_RE = /^[+]?[\d\s().-]{8,20}$/

export async function OPTIONS(request: Request) {
  return openPreflightResponse(request)
}

/**
 * Visitor contact form submit (name, phone, email).
 * Merges onto an existing phone contact when needed and always
 * records a form touch so returning leads stay visible for daily reports.
 */
export async function POST(request: Request) {
  const ip = getClientIp(request)
  const limit = checkRateLimit(`widget-contact:${ip}`, LIMIT)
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

  let body: { name?: string; phone?: string; email?: string }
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

  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : ''
  const phone =
    typeof body.phone === 'string' ? body.phone.trim().slice(0, 32) : ''
  const email =
    typeof body.email === 'string'
      ? body.email.trim().toLowerCase().slice(0, 200)
      : ''

  if (name.length < 2) {
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { error: 'Full name is required' },
      { status: 400 },
      { allowLocalhost },
    )
  }
  if (!PHONE_RE.test(phone) || phone.replace(/\D/g, '').length < 8) {
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { error: 'Valid phone number is required' },
      { status: 400 },
      { allowLocalhost },
    )
  }
  if (!EMAIL_RE.test(email)) {
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { error: 'Valid email is required' },
      { status: 400 },
      { allowLocalhost },
    )
  }

  const { data: sessionRow } = await db
    .from('website_visitor_sessions')
    .select('contact_id, conversation_id')
    .eq('id', session.sessionId)
    .maybeSingle()

  if (!sessionRow?.contact_id) {
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      { error: 'Session contact missing' },
      { status: 500 },
      { allowLocalhost },
    )
  }

  const conversationBefore =
    sessionRow.conversation_id || session.conversationId

  let resolved
  try {
    resolved = await resolveContactFromForm(db, {
      accountId: session.accountId,
      sessionId: session.sessionId,
      currentContactId: sessionRow.contact_id,
      currentConversationId: conversationBefore,
      name,
      phone,
      email,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to save contact'
    console.error('[widget/contact] resolve failed:', message)
    return jsonWithCors(
      request,
      session.widget.allowed_origins,
      {
        error: message.includes('duplicate') || message.includes('unique')
          ? 'This phone is already on file — please retry in a moment'
          : message || 'Failed to save contact',
      },
      { status: 500 },
      { allowLocalhost },
    )
  }

  // Purpose from the visit’s customer messages (current or merged thread).
  const { data: lastCustomer } = await db
    .from('messages')
    .select('content_text')
    .eq('conversation_id', resolved.conversationId)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const { data: enquiryRow } = await db
    .from('enquiries')
    .select('id, project_or_product, requirement')
    .eq('account_id', session.accountId)
    .eq('conversation_id', resolved.conversationId)
    .maybeSingle()

  const lastText = lastCustomer?.content_text?.trim() || null
  const purpose =
    enquiryRow?.project_or_product?.trim() ||
    extractPurposeFromText(lastText || '') ||
    enquiryRow?.requirement?.trim() ||
    null

  const enquiry = await upsertEnquiryFromCapture(db, {
    accountId: session.accountId,
    contactId: resolved.contactId,
    conversationId: resolved.conversationId,
    siteId: session.widget.site_id,
    widgetId: session.widget.id,
    channel: 'website',
    name: resolved.displayName,
    email,
    phone,
    requirement: lastText?.slice(0, 500) || null,
    projectOrProduct: purpose,
    source: resolved.merged ? 'website_chat_form_return' : 'website_chat_form',
    // Returning identity → new enquiry row; original lead/enquiry dates stay.
    forceCreate: resolved.merged,
  })

  if (enquiry?.enquiryId) {
    const { data: contactNow } = await db
      .from('contacts')
      .select('website_visitor_key')
      .eq('id', resolved.contactId)
      .maybeSingle()

    await recordWebsiteFormTouch(db, {
      accountId: session.accountId,
      enquiryId: enquiry.enquiryId,
      merged: resolved.merged,
      siteId: session.widget.site_id,
      widgetId: session.widget.id,
      previousContactId: resolved.previousContactId,
      visitorKey: contactNow?.website_visitor_key ?? null,
    })
  }

  if (resolved.merged) {
    await db.from('messages').insert({
      conversation_id: resolved.conversationId,
      sender_type: 'bot',
      content_type: 'text',
      content_text:
        'Lead returned via website chat form (matched existing phone).',
      status: 'sent',
      ai_generated: false,
    })
  }

  const continueText = leadGateContinueAfterForm(
    resolved.displayName,
    purpose,
    lastText,
    { returned: resolved.merged },
  )

  await db.from('messages').insert({
    conversation_id: resolved.conversationId,
    sender_type: 'bot',
    content_type: 'text',
    content_text: continueText,
    status: 'sent',
    ai_generated: false,
  })

  await db
    .from('conversations')
    .update({
      last_message_text: continueText.slice(0, 200),
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', resolved.conversationId)

  return jsonWithCors(
    request,
    session.widget.allowed_origins,
    {
      contactReady: true,
      name: resolved.displayName,
      email,
      phone,
      merged: resolved.merged,
      returned: resolved.merged,
      conversationId: resolved.conversationId,
    },
    { status: 200 },
    { allowLocalhost },
  )
}
