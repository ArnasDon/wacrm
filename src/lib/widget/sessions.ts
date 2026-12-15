import type { SupabaseClient } from '@supabase/supabase-js'
import { randomBytes } from 'crypto'
import {
  SESSION_TTL_SECONDS,
  hashToken,
  mintVisitorToken,
  signSessionClaims,
  verifySessionClaims,
} from './session-token'
import { accountHasAgentOnline } from './agents-online'
import type { PublicWidgetConfig, WebsiteWidget } from './types'

export function toPublicConfig(
  widget: WebsiteWidget,
  opts?: { agentsOnline?: boolean },
): PublicWidgetConfig {
  return {
    publicId: widget.public_id,
    name: widget.name,
    brandName: widget.brand_name ?? null,
    brandColor: widget.brand_color,
    logoUrl: widget.logo_url ?? null,
    welcomeMessage: widget.welcome_message,
    consentNotice: widget.consent_notice ?? null,
    languages: widget.languages ?? ['en'],
    primaryLanguage: widget.primary_language ?? 'en',
    suggestedQuestions: widget.suggested_questions ?? [],
    replyMode: widget.reply_mode ?? (widget.ai_enabled ? 'hybrid' : 'human_only'),
    continueWhatsappEnabled: widget.continue_whatsapp_enabled,
    contactFields: Array.isArray(widget.contact_fields)
      ? (widget.contact_fields as string[])
      : ['name', 'email', 'phone'],
    offlineMessage: widget.offline_message ?? null,
    agentsOnline: opts?.agentsOnline ?? false,
  }
}

export async function loadActiveWidgetByPublicId(
  db: SupabaseClient,
  publicId: string,
): Promise<WebsiteWidget | null> {
  const { data, error } = await db
    .from('website_widgets')
    .select('*')
    .eq('public_id', publicId)
    .eq('is_active', true)
    .maybeSingle()
  if (error || !data) return null
  return data as WebsiteWidget
}

function newVisitorKey(): string {
  return `wv_${randomBytes(16).toString('hex')}`
}

/**
 * Create or resume a visitor session for a widget.
 * Always uses service-role client — visitors have no auth.uid().
 */
export async function createVisitorSession(
  db: SupabaseClient,
  widget: WebsiteWidget,
  opts: {
    origin: string | null
    resumeVisitorKey?: string | null
    ownerUserId: string
  },
): Promise<{
  sessionToken: string
  visitorKey: string
  conversationId: string
  sessionId: string
  config: PublicWidgetConfig
  contactReady: boolean
  visitorName: string | null
}> {
  const visitorKey =
    opts.resumeVisitorKey && /^wv_[a-f0-9]{32}$/.test(opts.resumeVisitorKey)
      ? opts.resumeVisitorKey
      : newVisitorKey()

  // Find or create contact for this visitor key (empty phone — not a WA id).
  const { data: existingContact } = await db
    .from('contacts')
    .select('id, name, email, phone')
    .eq('account_id', widget.account_id)
    .eq('website_visitor_key', visitorKey)
    .maybeSingle()

  let contactId: string
  let contactReady = false
  let visitorName: string | null = null
  if (existingContact?.id) {
    contactId = existingContact.id
    const n = existingContact.name?.trim() || ''
    const e = existingContact.email?.trim() || ''
    const p = existingContact.phone?.trim() || ''
    contactReady =
      n.length >= 2 &&
      n.toLowerCase() !== 'website visitor' &&
      e.includes('@') &&
      p.replace(/\D/g, '').length >= 8
    visitorName = contactReady ? n : null
  } else {
    const { data: created, error: contactErr } = await db
      .from('contacts')
      .insert({
        user_id: opts.ownerUserId,
        account_id: widget.account_id,
        phone: '',
        name: 'Website visitor',
        website_visitor_key: visitorKey,
      })
      .select('id')
      .single()
    if (contactErr || !created) {
      throw new Error(contactErr?.message || 'Failed to create visitor contact')
    }
    contactId = created.id
  }

  // One conversation per contact (existing unique index).
  const { data: existingConv } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', widget.account_id)
    .eq('contact_id', contactId)
    .maybeSingle()

  let conversationId: string
  if (existingConv?.id) {
    conversationId = existingConv.id
    await db
      .from('conversations')
      .update({
        channel: 'website',
        widget_id: widget.id,
        status: 'open',
        updated_at: new Date().toISOString(),
      })
      .eq('id', conversationId)
      .eq('account_id', widget.account_id)
  } else {
    const { data: createdConv, error: convErr } = await db
      .from('conversations')
      .insert({
        user_id: opts.ownerUserId,
        account_id: widget.account_id,
        contact_id: contactId,
        channel: 'website',
        widget_id: widget.id,
        status: 'open',
        unread_count: 0,
      })
      .select('id')
      .single()
    if (convErr || !createdConv) {
      throw new Error(convErr?.message || 'Failed to create conversation')
    }
    conversationId = createdConv.id
  }

  const rawToken = mintVisitorToken()
  const tokenHash = hashToken(rawToken)
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000)

  const { data: session, error: sessErr } = await db
    .from('website_visitor_sessions')
    .insert({
      account_id: widget.account_id,
      widget_id: widget.id,
      contact_id: contactId,
      conversation_id: conversationId,
      token_hash: tokenHash,
      visitor_key: visitorKey,
      origin: opts.origin,
      expires_at: expiresAt.toISOString(),
    })
    .select('id')
    .single()

  if (sessErr || !session) {
    throw new Error(sessErr?.message || 'Failed to create visitor session')
  }

  const sessionToken = signSessionClaims({
    sid: session.id,
    wid: widget.id,
    aid: widget.account_id,
    cid: conversationId,
    exp: Math.floor(expiresAt.getTime() / 1000),
  })

  // Seed welcome once. Re-check for an existing welcome text so parallel
  // session creates (e.g. React Strict Mode) cannot insert duplicates.
  const welcome = widget.welcome_message?.trim() || ''
  if (welcome) {
    const { data: existingWelcome } = await db
      .from('messages')
      .select('id')
      .eq('conversation_id', conversationId)
      .eq('sender_type', 'bot')
      .eq('content_text', welcome)
      .limit(1)
      .maybeSingle()

    if (!existingWelcome) {
      const { count } = await db
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('conversation_id', conversationId)

      if ((count ?? 0) === 0) {
        await db.from('messages').insert({
          conversation_id: conversationId,
          sender_type: 'bot',
          content_type: 'text',
          content_text: welcome,
          status: 'sent',
        })
        await db
          .from('conversations')
          .update({
            last_message_text: welcome,
            last_message_at: new Date().toISOString(),
          })
          .eq('id', conversationId)
      }
    }
  }

  const agentsOnline = await accountHasAgentOnline(db, widget.account_id).catch(
    () => false,
  )

  return {
    sessionToken,
    visitorKey,
    conversationId,
    sessionId: session.id,
    config: toPublicConfig(widget, { agentsOnline }),
    contactReady,
    visitorName,
  }
}

export async function resolveSession(
  db: SupabaseClient,
  sessionToken: string,
): Promise<{
  sessionId: string
  widgetId: string
  accountId: string
  conversationId: string
  sessionCreatedAt: string
  widget: WebsiteWidget
} | null> {
  const claims = verifySessionClaims(sessionToken)
  if (!claims) return null

  // Do not require claims.cid to match — after a phone-merge the session
  // conversation may be retargeted while the JWT still carries the old cid.
  const { data: session } = await db
    .from('website_visitor_sessions')
    .select('id, expires_at, widget_id, account_id, conversation_id, created_at')
    .eq('id', claims.sid)
    .eq('widget_id', claims.wid)
    .eq('account_id', claims.aid)
    .maybeSingle()

  if (!session) return null
  if (new Date(session.expires_at).getTime() <= Date.now()) return null

  const widget = await db
    .from('website_widgets')
    .select('*')
    .eq('id', session.widget_id)
    .eq('is_active', true)
    .maybeSingle()

  if (!widget.data) return null

  await db
    .from('website_visitor_sessions')
    .update({ last_seen_at: new Date().toISOString() })
    .eq('id', session.id)

  return {
    sessionId: session.id,
    widgetId: session.widget_id,
    accountId: session.account_id,
    conversationId: session.conversation_id,
    sessionCreatedAt: session.created_at,
    widget: widget.data as WebsiteWidget,
  }
}

export async function accountOwnerUserId(
  db: SupabaseClient,
  accountId: string,
): Promise<string | null> {
  const { data } = await db
    .from('accounts')
    .select('owner_user_id')
    .eq('id', accountId)
    .maybeSingle()
  return data?.owner_user_id ?? null
}
