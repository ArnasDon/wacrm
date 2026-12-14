import type { SupabaseClient } from '@supabase/supabase-js'
import { hasUsableContact } from './extract-contact'

export interface EnquiryPatch {
  accountId: string
  contactId: string
  conversationId: string
  siteId?: string | null
  widgetId?: string | null
  channel?: 'website' | 'whatsapp' | 'other'
  name?: string | null
  email?: string | null
  phone?: string | null
  requirement?: string | null
  projectOrProduct?: string | null
  budget?: string | null
  location?: string | null
  timeline?: string | null
  summary?: string | null
  source?: string | null
  /** When true, always insert a new enquiry (returning visit / new need). */
  forceCreate?: boolean
}

function nextEnquiryNumber(): string {
  const d = new Date()
  const stamp = d.toISOString().slice(0, 10).replace(/-/g, '')
  const rand = Math.floor(Math.random() * 9000 + 1000)
  return `ENQ-${stamp}-${rand}`
}

/**
 * Create or update an enquiry as soon as usable contact data exists.
 * Updates merge non-empty fields; does not overwrite with blanks.
 */
export async function upsertEnquiryFromCapture(
  db: SupabaseClient,
  patch: EnquiryPatch,
): Promise<{ enquiryId: string; created: boolean } | null> {
  const usable = hasUsableContact(patch)
  if (!usable && !patch.requirement) {
    // Still allow update if an enquiry already exists for this conversation.
  }

  const { data: existing } = patch.forceCreate
    ? { data: null }
    : await db
        .from('enquiries')
        .select(
          'id, name, email, phone, requirement, project_or_product, budget, location, timeline, summary',
        )
        .eq('account_id', patch.accountId)
        .eq('conversation_id', patch.conversationId)
        .maybeSingle()

  if (!existing && !usable) return null

  if (existing) {
    const update: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    }
    if (patch.name) update.name = patch.name
    if (patch.email) update.email = patch.email
    if (patch.phone) update.phone = patch.phone
    if (patch.requirement) update.requirement = patch.requirement
    if (patch.projectOrProduct) update.project_or_product = patch.projectOrProduct
    if (patch.budget) update.budget = patch.budget
    if (patch.location) update.location = patch.location
    if (patch.timeline) update.timeline = patch.timeline
    if (patch.summary) update.summary = patch.summary
    if (patch.contactId) update.contact_id = patch.contactId

    await db
      .from('enquiries')
      .update(update)
      .eq('id', existing.id)
      .eq('account_id', patch.accountId)

    try {
      const { enqueueEnquiryDelivery } = await import('@/lib/crm/outbox')
      await enqueueEnquiryDelivery(db, {
        accountId: patch.accountId,
        enquiryId: existing.id,
        operation: 'update',
      })
    } catch (err) {
      console.warn('[enquiries] CRM enqueue failed:', err)
    }

    return { enquiryId: existing.id, created: false }
  }

  const { data: created, error } = await db
    .from('enquiries')
    .insert({
      account_id: patch.accountId,
      contact_id: patch.contactId,
      conversation_id: patch.conversationId,
      site_id: patch.siteId ?? null,
      widget_id: patch.widgetId ?? null,
      channel: patch.channel ?? 'website',
      enquiry_number: nextEnquiryNumber(),
      name: patch.name ?? null,
      email: patch.email ?? null,
      phone: patch.phone ?? null,
      requirement: patch.requirement ?? null,
      project_or_product: patch.projectOrProduct ?? null,
      budget: patch.budget ?? null,
      location: patch.location ?? null,
      timeline: patch.timeline ?? null,
      summary: patch.summary ?? null,
      source: patch.source ?? 'website_chat',
      qualification_status: 'new',
    })
    .select('id')
    .single()

  if (error || !created) {
    console.error('[enquiries] create failed:', error?.message)
    return null
  }

  try {
    const { enqueueEnquiryDelivery } = await import('@/lib/crm/outbox')
    await enqueueEnquiryDelivery(db, {
      accountId: patch.accountId,
      enquiryId: created.id,
      operation: 'create',
    })
  } catch (err) {
    console.warn('[enquiries] CRM enqueue failed:', err)
  }

  return { enquiryId: created.id, created: true }
}

export interface AttributionInput {
  accountId: string
  enquiryId: string
  isFirstTouch: boolean
  marketingPlatform?: string | null
  communicationChannel?: string | null
  utmSource?: string | null
  utmMedium?: string | null
  utmCampaign?: string | null
  utmContent?: string | null
  utmTerm?: string | null
  landingPage?: string | null
  referrer?: string | null
  gclid?: string | null
  fbclid?: string | null
  msclkid?: string | null
  ctwaClid?: string | null
  siteId?: string | null
  widgetId?: string | null
  opaqueRef?: string | null
  raw?: Record<string, unknown>
}

export async function recordAttributionEvent(
  db: SupabaseClient,
  input: AttributionInput,
): Promise<void> {
  const { error } = await db.from('enquiry_attribution_events').insert({
    account_id: input.accountId,
    enquiry_id: input.enquiryId,
    is_first_touch: input.isFirstTouch,
    marketing_platform: input.marketingPlatform ?? null,
    communication_channel: input.communicationChannel ?? 'website',
    utm_source: input.utmSource ?? null,
    utm_medium: input.utmMedium ?? null,
    utm_campaign: input.utmCampaign ?? null,
    utm_content: input.utmContent ?? null,
    utm_term: input.utmTerm ?? null,
    landing_page: input.landingPage ?? null,
    referrer: input.referrer ?? null,
    gclid: input.gclid ?? null,
    fbclid: input.fbclid ?? null,
    msclkid: input.msclkid ?? null,
    ctwa_clid: input.ctwaClid ?? null,
    site_id: input.siteId ?? null,
    widget_id: input.widgetId ?? null,
    opaque_ref: input.opaqueRef ?? null,
    raw: input.raw ?? {},
  })
  if (error) {
    console.error('[enquiries] attribution insert failed:', error.message)
  }
}

const FORM_TOUCH_DEBOUNCE_MS = 15 * 60 * 1000

/**
 * Record that a website chat form was submitted (new or returning).
 * Debounced per enquiry so rapid re-submits in one session do not spam
 * daily-report event rows, while a later same-day return still counts.
 */
export async function recordWebsiteFormTouch(
  db: SupabaseClient,
  opts: {
    accountId: string
    enquiryId: string
    merged: boolean
    siteId?: string | null
    widgetId?: string | null
    previousContactId?: string | null
    visitorKey?: string | null
  },
): Promise<{ recorded: boolean }> {
  const kind = opts.merged ? 'website_form_return' : 'website_form_submit'
  const since = new Date(Date.now() - FORM_TOUCH_DEBOUNCE_MS).toISOString()

  const { data: recent } = await db
    .from('enquiry_attribution_events')
    .select('id, raw, event_at')
    .eq('enquiry_id', opts.enquiryId)
    .eq('account_id', opts.accountId)
    .gte('event_at', since)
    .order('event_at', { ascending: false })
    .limit(8)

  const already =
    recent?.some((row) => {
      const raw = (row.raw ?? {}) as Record<string, unknown>
      return raw.kind === kind || raw.kind === 'website_form_submit' || raw.kind === 'website_form_return'
    }) ?? false

  if (already) return { recorded: false }

  await recordAttributionEvent(db, {
    accountId: opts.accountId,
    enquiryId: opts.enquiryId,
    isFirstTouch: !opts.merged,
    communicationChannel: 'website',
    siteId: opts.siteId,
    widgetId: opts.widgetId,
    raw: {
      kind,
      merged: opts.merged,
      previous_contact_id: opts.previousContactId ?? null,
      visitor_key: opts.visitorKey ?? null,
    },
  })

  return { recorded: true }
}
