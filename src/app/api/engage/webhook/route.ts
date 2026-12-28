import { createHmac, timingSafeEqual } from 'node:crypto'
import { NextResponse, after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { loadAiConfig } from '@/lib/ai/config'
import { buildSystemPrompt } from '@/lib/ai/defaults'
import { generateReply } from '@/lib/ai/generate'
import { retrieveKnowledge } from '@/lib/ai/knowledge'
import { handleCscWhatsAppIntake } from '@/lib/csc/whatsapp-intake'

export const runtime = 'nodejs'
export const maxDuration = 60

type EngageEvent = {
  id: string
  type: string
  created_at?: string
  org_id?: string
  data?: Record<string, unknown>
}

let adminClient: ReturnType<typeof createClient<any>> | null = null

function supabaseAdmin() {
  if (!adminClient) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) throw new Error('Supabase server environment is not configured')
    adminClient = createClient<any>(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  }
  return adminClient
}

function verifySignature(rawBody: string, header: string | null, secret: string) {
  if (!header) return false
  const parts = Object.fromEntries(
    header.split(',').map((part) => {
      const [key, ...value] = part.trim().split('=')
      return [key, value.join('=')]
    }),
  )
  const timestamp = Number(parts.t)
  const signature = parts.v1 ?? ''
  if (!Number.isInteger(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > 300) {
    return false
  }
  if (!/^[a-f0-9]{64}$/i.test(signature)) return false

  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest()
  const supplied = Buffer.from(signature, 'hex')
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function textValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function safeTimestamp(value: unknown, fallback: string) {
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) {
    return new Date(value).toISOString()
  }
  return fallback
}

async function processReceivedMessage(event: EngageEvent): Promise<{ accountId: string; ownerUserId: string; contactId: string; phone: string; conversationId: string; phoneNumberId: string | null; body: string; contentType: string; mediaId: string | null; mediaFilename: string | null; shouldReply: boolean; aiAutoreplyDisabled: boolean } | null> {
  const data = asObject(event.data)
  const from = textValue(data.from)
  if (!from) {
    console.warn('[engage] inbound event has no sender number; skipping', event.id)
    return null
  }

  const digits = from.replace(/\D/g, '')
  if (!/^\d{8,15}$/.test(digits)) {
    console.warn('[engage] inbound sender number is not valid international format')
    return null
  }

  const providerOrgId = textValue(event.org_id)
  const phoneNumberId = textValue(data.phone_number_id)
  if (!providerOrgId || !phoneNumberId) {
    console.warn('[engage] inbound event is missing provider organisation or phone number mapping', event.id)
    return null
  }

  const db = supabaseAdmin()
  const { data: mapping, error: mappingError } = await db
    .from('engage_account_mappings')
    .select('account_id,owner_user_id')
    .eq('provider_org_id', providerOrgId)
    .eq('phone_number_id', phoneNumberId)
    .maybeSingle()
  if (mappingError) throw mappingError
  if (!mapping) {
    console.warn('[engage] no CSC mapping for provider number; event safely ignored', {
      eventId: event.id,
      providerOrgId,
      phoneNumberId,
    })
    return null
  }
  const accountId = mapping.account_id as string
  const ownerUserId = mapping.owner_user_id as string
  const phone = `+${digits}`
  const displayName = textValue(data.profile_name)?.slice(0, 160) ?? phone

  let { data: contact, error: contactError } = await db
    .from('contacts')
    .select('id')
    .eq('account_id', accountId)
    .eq('phone_normalized', digits)
    .maybeSingle()

  if (contactError) throw contactError

  if (!contact) {
    const inserted = await db
      .from('contacts')
      .insert({
        account_id: accountId,
        user_id: ownerUserId,
        phone,
        name: displayName,
      })
      .select('id')
      .single()

    if (inserted.error?.code === '23505') {
      const retry = await db
        .from('contacts')
        .select('id')
        .eq('account_id', accountId)
        .eq('phone_normalized', digits)
        .maybeSingle()
      if (retry.error || !retry.data) throw retry.error ?? new Error('Contact could not be resolved')
      contact = retry.data
    } else if (inserted.error || !inserted.data) {
      throw inserted.error ?? new Error('Contact could not be created')
    } else {
      contact = inserted.data
    }
  } else if (displayName !== phone) {
    await db
      .from('contacts')
      .update({ name: displayName, updated_at: new Date().toISOString() })
      .eq('id', contact!.id)
      .eq('account_id', accountId)
  }

  let { data: conversation, error: conversationError } = await db
    .from('conversations')
    .select('id,status,first_inbound_at,ai_autoreply_disabled')
    .eq('account_id', accountId)
    .eq('contact_id', contact!.id)
    .maybeSingle()

  if (conversationError) throw conversationError

  if (!conversation) {
    const inserted = await db
      .from('conversations')
      .insert({
        account_id: accountId,
        user_id: ownerUserId,
        contact_id: contact!.id,
        status: 'open',
      })
      .select('id,status,first_inbound_at,ai_autoreply_disabled')
      .single()

    if (inserted.error?.code === '23505') {
      const retry = await db
        .from('conversations')
        .select('id,status,first_inbound_at,ai_autoreply_disabled')
        .eq('account_id', accountId)
        .eq('contact_id', contact!.id)
        .single()
      if (retry.error) throw retry.error
      conversation = retry.data
    } else if (inserted.error || !inserted.data) {
      throw inserted.error ?? new Error('Conversation could not be created')
    } else {
      conversation = inserted.data
    }
  }

  const content = asObject(data.content)
  const contentTypeRaw = textValue(content.type) ?? textValue(data.type) ?? 'text'
  const allowedTypes = new Set(['text', 'image', 'document', 'audio', 'video', 'location', 'interactive'])
  const contentType = allowedTypes.has(contentTypeRaw) ? contentTypeRaw : 'text'
  const typedContent = asObject(content[contentType])
  const textObject = asObject(content.text)
  const body = textValue(textObject.body)
    ?? textValue(typedContent.caption)
    ?? textValue(typedContent.body)
    ?? textValue(data.text)
    ?? (contentType === 'location' ? 'Location received' : `[${contentType} message]`)
  const receivedAt = safeTimestamp(data.timestamp ?? event.created_at, new Date().toISOString())
  const providerMessageId = textValue(data.id) ?? textValue(data.wamid) ?? event.id
  const mediaUrl = textValue(typedContent.url) ?? textValue(typedContent.link)
  const mediaId = textValue(typedContent.id) ?? textValue(typedContent.media_id)
  const mediaFilename = textValue(typedContent.filename) ?? textValue(typedContent.file_name) ?? textValue(typedContent.name)

  const { data: insertedMessage, error: messageError } = await db
    .from('messages')
    .upsert(
      {
        conversation_id: conversation!.id,
        sender_type: 'customer',
        content_type: contentType,
        content_text: body.slice(0, 4096),
        media_url: mediaUrl,
        message_id: providerMessageId,
        status: 'delivered',
        created_at: receivedAt,
      },
      { onConflict: 'conversation_id,message_id', ignoreDuplicates: true },
    )
    .select('id')

  if (messageError) throw messageError
  if (!insertedMessage?.length) return null

  const { error: bumpError } = await db.rpc('bump_conversation_on_inbound', {
    p_conversation_id: conversation!.id,
    p_last_message_text: body.slice(0, 500),
  })
  if (bumpError) throw bumpError

  await db
    .from('conversations')
    .update({
      status: conversation!.status === 'closed' ? 'open' : conversation!.status,
      first_inbound_at: conversation!.first_inbound_at ?? receivedAt,
      last_inbound_at: receivedAt,
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversation!.id)
    .eq('account_id', accountId)

  return {
    accountId,
    ownerUserId,
    contactId: contact!.id,
    phone,
    conversationId: conversation!.id,
    phoneNumberId: textValue(data.phone_number_id),
    body: body.slice(0, 4096),
    contentType,
    mediaId,
    mediaFilename,
    shouldReply: contentType === 'text',
    aiAutoreplyDisabled: conversation!.ai_autoreply_disabled === true,
  }
}

async function generateAiReply(accountId: string, conversationId: string): Promise<{ reply: string | null; handoff: boolean; handoffAgentId: string | null }> {
  // The account's encrypted BYOK config is the only source of AI credentials.
  // No global Gemini key is used for customer auto-replies.
  const config = await loadAiConfig(accountId)
  if (!config || !config.isActive || !config.autoReplyEnabled) {
    return { reply: null, handoff: false, handoffAgentId: null }
  }

  const db = supabaseAdmin()
  const { count, error: countError } = await db
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'bot')
    .eq('ai_generated', true)
  if (countError) throw countError
  if ((count ?? 0) >= config.autoReplyMaxPerConversation) {
    console.info('[engage] auto-reply limit reached for conversation', conversationId)
    return { reply: null, handoff: false, handoffAgentId: null }
  }

  const { data: history, error } = await db
    .from('messages')
    .select('sender_type,content_text')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(20)
  if (error) throw error

  const messages = (history ?? [])
    .reverse()
    .filter((message: { sender_type: string; content_text: string | null }) =>
      message.sender_type === 'customer' || message.sender_type === 'bot' || message.sender_type === 'agent'
    )
    .map((message: { sender_type: string; content_text: string | null }) => ({
      role: message.sender_type === 'customer' ? 'user' as const : 'assistant' as const,
      content: (message.content_text ?? '').slice(0, 1200),
    }))
    .filter((message: { role: 'user' | 'assistant'; content: string }) => message.content.length > 0)

  // Retrieve only this CSC account's own knowledge excerpts. Retrieval is
  // best-effort and falls back to the existing safe handoff behaviour.
  const latestCustomerMessage = [...messages].reverse().find((message) => message.role === 'user')?.content ?? ''
  const knowledge = await retrieveKnowledge(db, accountId, config, latestCustomerMessage, 4)
  const systemPrompt = buildSystemPrompt({
    userPrompt: config.systemPrompt,
    mode: 'auto_reply',
    knowledge,
  })
  const generated = await generateReply({ config, systemPrompt, messages })
  if (generated.handoff) {
    console.info('[engage] AI requested human handoff for conversation', conversationId)
    return { reply: null, handoff: true, handoffAgentId: config.handoffAgentId }
  }
  return {
    reply: generated.text ? generated.text.slice(0, 3500) : null,
    handoff: false,
    handoffAgentId: null,
  }
}

async function sendAiReply(input: {
  phone: string
  conversationId: string
  phoneNumberId: string | null
  reply: string
  eventId: string
}) {
  const apiKey = process.env.ENGAGE_API_KEY
  if (!apiKey) throw new Error('ENGAGE_API_KEY is not configured')

  const response = await fetch('https://engage.shwastik.com/v1/messages', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `janseva-ai-${input.eventId}`,
    },
    body: JSON.stringify({
      to: input.phone.replace(/^\+/, ''),
      ...(input.phoneNumberId ? { phone_number_id: input.phoneNumberId } : {}),
      type: 'text',
      text: { body: input.reply },
    }),
    signal: AbortSignal.timeout(15000),
    cache: 'no-store',
  })

  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message = payload?.error?.message ?? payload?.message ?? `Engage send failed with HTTP ${response.status}`
    throw new Error(String(message).slice(0, 500))
  }

  const providerMessageId = textValue(payload?.id)
  if (!providerMessageId) throw new Error('Engage accepted the reply without returning a message id')
  const providerStatus = textValue(payload?.status)
  const initialStatus = providerStatus === 'sent' || providerStatus === 'delivered' || providerStatus === 'read'
    ? providerStatus
    : 'sending'

  const db = supabaseAdmin()
  const { error } = await db
    .from('messages')
    .upsert({
      conversation_id: input.conversationId,
      sender_type: 'bot',
      content_type: 'text',
      content_text: input.reply,
      message_id: providerMessageId,
      status: initialStatus,
      ai_generated: true,
    }, { onConflict: 'conversation_id,message_id', ignoreDuplicates: true })
  if (error) throw error
}

async function processEvent(event: EngageEvent) {
  const db = supabaseAdmin()
  const { error: ledgerError } = await db
    .from('engage_webhook_events')
    .upsert(
      {
        event_id: event.id,
        event_type: event.type,
        org_id: event.org_id ?? null,
        payload: event,
        processing_status: 'pending',
        last_error: null,
      },
      { onConflict: 'event_id', ignoreDuplicates: true },
    )
  if (ledgerError) throw ledgerError

  const { data: ledger, error: readError } = await db
    .from('engage_webhook_events')
    .select('processing_status')
    .eq('event_id', event.id)
    .single()
  if (readError) throw readError
  if (ledger.processing_status === 'processed') return

  try {
    if (event.type === 'message.received') {
      const inbound = await processReceivedMessage(event)
      if (inbound && !inbound.aiAutoreplyDisabled) {
        // Deterministic CSC intake runs before free-form AI. It owns service
        // selection, applicant fields, consent, document collection and handoff.
        await handleCscWhatsAppIntake({
          db,
          accountId: inbound.accountId,
          ownerUserId: inbound.ownerUserId,
          contactId: inbound.contactId,
          conversationId: inbound.conversationId,
          phone: inbound.phone,
          phoneNumberId: inbound.phoneNumberId,
          eventId: event.id,
          body: inbound.body,
          contentType: inbound.contentType,
          mediaId: inbound.mediaId,
          mediaFilename: inbound.mediaFilename,
        })
      }
    } else if (event.type === 'webhook.test') {
      // A successful no-op confirms the endpoint and signature are working.
    } else if (event.type === 'message.status') {
      const statusData = asObject(event.data)
      const providerMessageId = textValue(statusData.id)
      const providerStatus = textValue(statusData.status)
      const statusMap: Record<string, 'sending' | 'sent' | 'delivered' | 'read' | 'failed'> = {
        queued: 'sending',
        scheduled: 'sending',
        sending: 'sending',
        retrying: 'sending',
        sent: 'sent',
        delivered: 'delivered',
        read: 'read',
        played: 'delivered',
        failed: 'failed',
        cancelled: 'failed',
      }
      const mappedStatus = providerStatus ? statusMap[providerStatus] : undefined
      if (providerMessageId && mappedStatus) {
        const providerError = asObject(statusData.error)
        const errorCode = typeof providerError.code === 'number' ? providerError.code : null
        const errorTitle = textValue(providerError.title)
        const errorDetails = textValue(providerError.detail)
        const { error: statusUpdateError } = await db
          .from('messages')
          .update({
            status: mappedStatus,
            error_code: errorCode,
            error_title: errorTitle,
            error_details: errorDetails,
          })
          .eq('message_id', providerMessageId)
          .eq('sender_type', 'bot')
        if (statusUpdateError) throw statusUpdateError
      } else {
        console.warn('[engage] ignored incomplete or unsupported message.status event', event.id)
      }
    } else {
      console.info('[engage] acknowledged event type:', event.type)
    }

    const { error: updateError } = await db
      .from('engage_webhook_events')
      .update({ processing_status: 'processed', processed_at: new Date().toISOString(), last_error: null })
      .eq('event_id', event.id)
    if (updateError) throw updateError
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown processing error'
    await db
      .from('engage_webhook_events')
      .update({ processing_status: 'failed', last_error: message.slice(0, 1000) })
      .eq('event_id', event.id)
    throw error
  }
}

export async function GET() {
  return NextResponse.json({ service: 'JANSEVA AI Engage webhook', ready: true })
}

export async function POST(request: Request) {
  const rawBody = await request.text()
  if (rawBody.length > 1024 * 1024) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  }

  const secret = process.env.ENGAGE_WEBHOOK_SECRET
  if (!secret) {
    return NextResponse.json({ error: 'Webhook is not configured' }, { status: 503 })
  }
  if (!verifySignature(rawBody, request.headers.get('Engage-Signature'), secret)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let event: EngageEvent
  try {
    event = JSON.parse(rawBody) as EngageEvent
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  if (!event || typeof event.id !== 'string' || typeof event.type !== 'string') {
    return NextResponse.json({ error: 'Invalid event envelope' }, { status: 400 })
  }
  const headerEventId = request.headers.get('Engage-Event-Id')
  const headerEventType = request.headers.get('Engage-Event-Type')
  if ((headerEventId && headerEventId !== event.id) || (headerEventType && headerEventType !== event.type)) {
    return NextResponse.json({ error: 'Event headers do not match payload' }, { status: 400 })
  }

  after(async () => {
    try {
      await processEvent(event)
    } catch (error) {
      console.error('[engage] event processing failed:', error)
    }
  })

  return new Response('ok', { status: 200, headers: { 'Content-Type': 'text/plain' } })
}
