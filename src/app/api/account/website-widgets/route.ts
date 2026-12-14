import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { randomBytes } from 'crypto'

function newPublicId(): string {
  return `wg_${randomBytes(12).toString('hex')}`
}

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const { data: sites, error: sitesErr } = await supabase
      .from('website_sites')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: true })
    if (sitesErr) {
      return NextResponse.json({ error: sitesErr.message }, { status: 500 })
    }

    const { data: widgets, error: widgetsErr } = await supabase
      .from('website_widgets')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: true })
    if (widgetsErr) {
      return NextResponse.json({ error: widgetsErr.message }, { status: 500 })
    }

    return NextResponse.json({ sites: sites ?? [], widgets: widgets ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const body = await request.json()
    const action = typeof body.action === 'string' ? body.action : 'create_widget'

    if (action === 'create_site') {
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!name) {
        return NextResponse.json({ error: 'name required' }, { status: 400 })
      }
      const { data, error } = await supabase
        .from('website_sites')
        .insert({
          account_id: accountId,
          name,
          created_by: userId,
        })
        .select()
        .single()
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 })
      }
      return NextResponse.json({ site: data }, { status: 201 })
    }

    if (action === 'create_widget') {
      const siteId = typeof body.siteId === 'string' ? body.siteId : ''
      const name =
        typeof body.name === 'string' && body.name.trim()
          ? body.name.trim()
          : 'Website chat'
      const allowedOrigins = Array.isArray(body.allowedOrigins)
        ? body.allowedOrigins
            .filter((o: unknown) => typeof o === 'string')
            .map((o: string) => o.trim())
            .filter(Boolean)
        : ['http://localhost:3000']

      if (!siteId) {
        return NextResponse.json({ error: 'siteId required' }, { status: 400 })
      }

      const { data: site } = await supabase
        .from('website_sites')
        .select('id')
        .eq('id', siteId)
        .eq('account_id', accountId)
        .maybeSingle()
      if (!site) {
        return NextResponse.json({ error: 'Site not found' }, { status: 404 })
      }

      const replyMode =
        body.replyMode === 'ai_only' ||
        body.replyMode === 'human_only' ||
        body.replyMode === 'hybrid'
          ? body.replyMode
          : 'hybrid'
      const suggestedQuestions = Array.isArray(body.suggestedQuestions)
        ? body.suggestedQuestions
            .filter((q: unknown) => typeof q === 'string' && q.trim())
            .map((q: string) => q.trim().slice(0, 200))
            .slice(0, 8)
        : []

      const { data, error } = await supabase
        .from('website_widgets')
        .insert({
          account_id: accountId,
          site_id: siteId,
          public_id: newPublicId(),
          name,
          allowed_origins: allowedOrigins,
          brand_name:
            typeof body.brandName === 'string' ? body.brandName.trim() : null,
          brand_color:
            typeof body.brandColor === 'string' && body.brandColor.trim()
              ? body.brandColor.trim()
              : '#6d28d9',
          logo_url: typeof body.logoUrl === 'string' ? body.logoUrl.trim() : null,
          welcome_message:
            typeof body.welcomeMessage === 'string' && body.welcomeMessage.trim()
              ? body.welcomeMessage.trim()
              : 'Hi! How can we help?',
          consent_notice:
            typeof body.consentNotice === 'string' ? body.consentNotice : null,
          languages: Array.isArray(body.languages)
            ? body.languages.filter((l: unknown) => typeof l === 'string')
            : ['en'],
          reply_mode: replyMode,
          ai_enabled: replyMode !== 'human_only',
          suggested_questions: suggestedQuestions,
          continue_whatsapp_enabled:
            typeof body.continueWhatsappEnabled === 'boolean'
              ? body.continueWhatsappEnabled
              : true,
          created_by: userId,
        })
        .select()
        .single()
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 })
      }
      return NextResponse.json({ widget: data }, { status: 201 })
    }

    if (action === 'update_widget') {
      const widgetId = typeof body.widgetId === 'string' ? body.widgetId : ''
      if (!widgetId) {
        return NextResponse.json({ error: 'widgetId required' }, { status: 400 })
      }
      const patch: Record<string, unknown> = {}
      if (typeof body.name === 'string') patch.name = body.name.trim()
      if (typeof body.isActive === 'boolean') patch.is_active = body.isActive
      if (Array.isArray(body.allowedOrigins)) {
        patch.allowed_origins = body.allowedOrigins
          .filter((o: unknown) => typeof o === 'string')
          .map((o: string) => o.trim())
          .filter(Boolean)
      }
      if (body.brandName === null) patch.brand_name = null
      else if (typeof body.brandName === 'string')
        patch.brand_name = body.brandName.trim() || null
      if (typeof body.brandColor === 'string') patch.brand_color = body.brandColor
      if (typeof body.welcomeMessage === 'string')
        patch.welcome_message = body.welcomeMessage
      if (typeof body.consentNotice === 'string')
        patch.consent_notice = body.consentNotice || null
      if (typeof body.continueWhatsappEnabled === 'boolean')
        patch.continue_whatsapp_enabled = body.continueWhatsappEnabled
      if (
        body.replyMode === 'ai_only' ||
        body.replyMode === 'human_only' ||
        body.replyMode === 'hybrid'
      ) {
        patch.reply_mode = body.replyMode
        patch.ai_enabled = body.replyMode !== 'human_only'
      }
      if (Array.isArray(body.suggestedQuestions)) {
        patch.suggested_questions = body.suggestedQuestions
          .filter((q: unknown) => typeof q === 'string' && q.trim())
          .map((q: string) => q.trim().slice(0, 200))
          .slice(0, 8)
      }
      if (typeof body.logoUrl === 'string') patch.logo_url = body.logoUrl.trim() || null
      if (typeof body.offlineMessage === 'string')
        patch.offline_message = body.offlineMessage.trim() || null
      if (typeof body.flowId === 'string')
        patch.flow_id = body.flowId.trim() || null
      if (Array.isArray(body.contactFields)) {
        patch.contact_fields = body.contactFields
          .filter((f: unknown) => typeof f === 'string' && f.trim())
          .map((f: string) => f.trim())
          .slice(0, 12)
      }
      if (body.businessHours === null) patch.business_hours = null
      else if (body.businessHours && typeof body.businessHours === 'object') {
        patch.business_hours = body.businessHours
      }

      const { data, error } = await supabase
        .from('website_widgets')
        .update(patch)
        .eq('id', widgetId)
        .eq('account_id', accountId)
        .select()
        .single()
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 })
      }
      return NextResponse.json({ widget: data })
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
