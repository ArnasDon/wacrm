import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import {
  bucketMarketingPlatform,
  DEFAULT_LEAD_INTEL_TZ,
  resolveLeadIntelRange,
} from '@/lib/lead-intelligence/metrics'

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const url = new URL(request.url)
    const range = resolveLeadIntelRange({
      preset: url.searchParams.get('preset'),
      from: url.searchParams.get('from'),
      to: url.searchParams.get('to'),
      timezone: url.searchParams.get('timezone') || DEFAULT_LEAD_INTEL_TZ,
    })
    const { fromIso, toIso } = range

    const [
      websiteConvs,
      waConvs,
      contactsCreated,
      enquiries,
      attrEvents,
      crmRows,
      aiMsgs,
      handedOver,
    ] = await Promise.all([
      supabase
        .from('conversations')
        .select('id, contact_id, channel, assigned_agent_id, ai_autoreply_disabled')
        .eq('account_id', accountId)
        .eq('channel', 'website')
        .gte('created_at', fromIso)
        .lt('created_at', toIso),
      supabase
        .from('conversations')
        .select('id, contact_id, channel, assigned_agent_id, ai_autoreply_disabled')
        .eq('account_id', accountId)
        .eq('channel', 'whatsapp')
        .gte('created_at', fromIso)
        .lt('created_at', toIso),
      supabase
        .from('contacts')
        .select('id, name, phone, email, created_at')
        .eq('account_id', accountId)
        .gte('created_at', fromIso)
        .lt('created_at', toIso),
      supabase
        .from('enquiries')
        .select(
          'id, contact_id, qualification_status, channel, project_or_product, site_id, widget_id, created_at, name, phone, email',
        )
        .eq('account_id', accountId)
        .gte('created_at', fromIso)
        .lt('created_at', toIso),
      supabase
        .from('enquiry_attribution_events')
        .select(
          'id, enquiry_id, is_first_touch, marketing_platform, communication_channel, utm_source, utm_medium, utm_campaign, site_id, widget_id, raw, event_at',
        )
        .eq('account_id', accountId)
        .gte('event_at', fromIso)
        .lt('event_at', toIso),
      supabase
        .from('crm_delivery_outbox')
        .select('id, status, enquiry_id, created_at')
        .eq('account_id', accountId)
        .gte('created_at', fromIso)
        .lt('created_at', toIso),
      supabase
        .from('messages')
        .select('id, conversation_id')
        .eq('ai_generated', true)
        .gte('created_at', fromIso)
        .lt('created_at', toIso)
        .limit(5000),
      supabase
        .from('conversations')
        .select('id, contact_id')
        .eq('account_id', accountId)
        .eq('ai_autoreply_disabled', true)
        .gte('updated_at', fromIso)
        .lt('updated_at', toIso),
    ])

    const website = websiteConvs.data ?? []
    const whatsapp = waConvs.data ?? []
    const allConvs = [...website, ...whatsapp]
    const contactIds = new Set(
      allConvs.map((c) => c.contact_id).filter(Boolean) as string[],
    )

    const newIdentifiable = (contactsCreated.data ?? []).filter((c) => {
      const anon =
        !c.phone &&
        !c.email &&
        (c.name || '').toLowerCase().includes('visitor')
      return !anon && (!!c.phone || !!c.email)
    })

    const attrs = attrEvents.data ?? []
    const returningContactViaEnquiry = new Set<string>()
    const enquiryById = new Map(
      (enquiries.data ?? []).map((e) => [e.id, e] as const),
    )
    // Need contact ids for return events — fetch enquiry contacts for attr enquiry ids
    const returnEnquiryIds = attrs
      .filter((a) => {
        const raw = (a.raw ?? {}) as Record<string, unknown>
        return (
          raw.kind === 'website_form_return' ||
          (a.is_first_touch === false &&
            (a.communication_channel || '') === 'website')
        )
      })
      .map((a) => a.enquiry_id)

    let returningLeads = 0
    if (returnEnquiryIds.length) {
      const { data: retEnq } = await supabase
        .from('enquiries')
        .select('id, contact_id')
        .eq('account_id', accountId)
        .in('id', returnEnquiryIds)
      for (const e of retEnq ?? []) {
        if (e.contact_id) returningContactViaEnquiry.add(e.contact_id)
      }
      returningLeads = returningContactViaEnquiry.size
    }

    const enq = enquiries.data ?? []
    const byStatus = (s: string) =>
      enq.filter((e) => e.qualification_status === s).length

    const aiConvIds = new Set(
      (aiMsgs.data ?? []).map((m) => m.conversation_id).filter(Boolean),
    )
    // Restrict AI-handled to this account's conversations
    const accountConvIds = new Set(allConvs.map((c) => c.id))
    const aiHandled = [...aiConvIds].filter((id) => accountConvIds.has(id)).length
    // Also count older conversations that received AI in range
    const { count: aiHandledBroad } = await supabase
      .from('conversations')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .in('id', [...aiConvIds].slice(0, 200) || ['00000000-0000-0000-0000-000000000000'])

    void aiHandledBroad
    const humanHandled = allConvs.filter((c) => !!c.assigned_agent_id).length
    const handovers = (handedOver.data ?? []).length

    const crm = crmRows.data ?? []
    const crmSuccess = crm.filter(
      (r) => r.status === 'delivered' || r.status === 'success',
    ).length
    const crmFailure = crm.filter(
      (r) => r.status === 'failed' || r.status === 'dead',
    ).length

    const marketing: Record<string, number> = {
      google_ads: 0,
      meta_ads: 0,
      organic: 0,
      direct: 0,
      referral: 0,
      other: 0,
    }
    const utmSource: Record<string, number> = {}
    const utmMedium: Record<string, number> = {}
    const utmCampaign: Record<string, number> = {}
    const byProject: Record<string, number> = {}

    for (const a of attrs) {
      if (a.is_first_touch) {
        const bucket = bucketMarketingPlatform(a.marketing_platform || a.utm_source)
        marketing[bucket] = (marketing[bucket] || 0) + 1
      }
      if (a.utm_source)
        utmSource[a.utm_source] = (utmSource[a.utm_source] || 0) + 1
      if (a.utm_medium)
        utmMedium[a.utm_medium] = (utmMedium[a.utm_medium] || 0) + 1
      if (a.utm_campaign)
        utmCampaign[a.utm_campaign] = (utmCampaign[a.utm_campaign] || 0) + 1
    }
    for (const e of enq) {
      const key = e.project_or_product || 'unspecified'
      byProject[key] = (byProject[key] || 0) + 1
    }

    // Returning leads table
    const returningRows: Array<Record<string, unknown>> = []
    if (returningContactViaEnquiry.size) {
      const ids = [...returningContactViaEnquiry]
      const { data: contacts } = await supabase
        .from('contacts')
        .select('id, name, phone, email, created_at')
        .eq('account_id', accountId)
        .in('id', ids)

      const { data: allEnqForContacts } = await supabase
        .from('enquiries')
        .select(
          'id, contact_id, created_at, qualification_status, assigned_agent_id, channel',
        )
        .eq('account_id', accountId)
        .in('contact_id', ids)
        .order('created_at', { ascending: true })

      const { data: allAttr } = await supabase
        .from('enquiry_attribution_events')
        .select(
          'enquiry_id, is_first_touch, marketing_platform, utm_source, utm_campaign, event_at, raw',
        )
        .eq('account_id', accountId)
        .in(
          'enquiry_id',
          (allEnqForContacts ?? []).map((e) => e.id),
        )
        .order('event_at', { ascending: true })

      const { data: crmFor } = await supabase
        .from('crm_delivery_outbox')
        .select('enquiry_id, status, external_record_id')
        .eq('account_id', accountId)
        .in(
          'enquiry_id',
          (allEnqForContacts ?? []).map((e) => e.id),
        )

      for (const c of contacts ?? []) {
        const cEnq = (allEnqForContacts ?? []).filter((e) => e.contact_id === c.id)
        const first = cEnq[0]
        const latest = cEnq[cEnq.length - 1]
        const eids = new Set(cEnq.map((e) => e.id))
        const cAttr = (allAttr ?? []).filter((a) => eids.has(a.enquiry_id))
        const firstTouch = cAttr.find((a) => a.is_first_touch) || cAttr[0]
        const lastTouch = cAttr[cAttr.length - 1]
        const returns = cAttr.filter((a) => {
          const raw = (a.raw ?? {}) as Record<string, unknown>
          return raw.kind === 'website_form_return' || a.is_first_touch === false
        }).length
        const crmStatuses = (crmFor ?? [])
          .filter((r) => eids.has(r.enquiry_id))
          .map((r) => r.status)
        returningRows.push({
          contactId: c.id,
          name: c.name,
          phone: c.phone,
          email: c.email,
          firstEnquiryAt: first?.created_at ?? c.created_at,
          latestInteractionAt: lastTouch?.event_at ?? latest?.created_at,
          returnTouches: returns,
          originalSource:
            firstTouch?.marketing_platform ||
            firstTouch?.utm_source ||
            null,
          latestSource:
            lastTouch?.marketing_platform || lastTouch?.utm_source || null,
          campaignHistory: [
            ...new Set(
              cAttr
                .map((a) => a.utm_campaign)
                .filter(Boolean) as string[],
            ),
          ],
          qualificationStatus: latest?.qualification_status ?? null,
          assignedAgentId: latest?.assigned_agent_id ?? null,
          channels: [...new Set(cEnq.map((e) => e.channel))],
          crmStatus: crmStatuses[crmStatuses.length - 1] ?? null,
          enquiryIds: cEnq.map((e) => e.id),
        })
      }
    }

    void enquiryById

    return NextResponse.json({
      range,
      countingRules: {
        conversations: 'Distinct conversation rows created in range by channel',
        uniqueContacts: 'Distinct contact_id on those conversations',
        newIdentifiableLeads:
          'Contacts created in range with phone or email (excludes anonymous visitors)',
        returningLeads:
          'Distinct contacts with website_form_return / non-first-touch website attribution in range',
        enquiries: 'Distinct enquiry rows created in range',
        aiHandled: 'Distinct conversations with ≥1 ai_generated message in range',
        handovers: 'Conversations with ai_autoreply_disabled updated in range',
      },
      metrics: {
        websiteConversations: website.length,
        whatsappConversations: whatsapp.length,
        uniqueContacts: contactIds.size,
        newIdentifiableLeads: newIdentifiable.length,
        returningLeads,
        totalEnquiries: enq.length,
        qualifiedEnquiries: byStatus('qualified'),
        unqualifiedEnquiries: byStatus('unqualified'),
        pendingQualification: byStatus('new') + byStatus('pending'),
        aiHandledConversations: aiHandled,
        humanHandledConversations: humanHandled,
        humanHandoverCount: handovers,
        crmDeliverySuccesses: crmSuccess,
        crmDeliveryFailures: crmFailure,
      },
      attribution: {
        firstTouchByPlatform: marketing,
        utmSource,
        utmMedium,
        utmCampaign,
        byProjectOrService: byProject,
      },
      returningLeads: returningRows,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
