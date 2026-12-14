import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import {
  DEFAULT_LEAD_INTEL_TZ,
  resolveLeadIntelRange,
} from '@/lib/lead-intelligence/metrics'

function csvEscape(v: unknown): string {
  const s = v == null ? '' : String(v)
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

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

    const { data: attrs } = await supabase
      .from('enquiry_attribution_events')
      .select(
        'enquiry_id, is_first_touch, marketing_platform, utm_source, utm_medium, utm_campaign, communication_channel, event_at, raw',
      )
      .eq('account_id', accountId)
      .gte('event_at', range.fromIso)
      .lt('event_at', range.toIso)
      .order('event_at', { ascending: false })
      .limit(5000)

    const enquiryIds = [...new Set((attrs ?? []).map((a) => a.enquiry_id))]
    const { data: enquiries } =
      enquiryIds.length === 0
        ? { data: [] as Array<Record<string, unknown>> }
        : await supabase
            .from('enquiries')
            .select(
              'id, enquiry_number, name, phone, email, channel, qualification_status, project_or_product, created_at',
            )
            .eq('account_id', accountId)
            .in('id', enquiryIds)

    const byId = new Map((enquiries ?? []).map((e) => [e.id as string, e]))

    const header = [
      'event_at',
      'is_first_touch',
      'kind',
      'marketing_platform',
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'channel',
      'enquiry_number',
      'name',
      'phone',
      'email',
      'qualification_status',
      'project_or_product',
    ]

    const lines = [header.join(',')]
    for (const a of attrs ?? []) {
      const e = byId.get(a.enquiry_id) || {}
      const raw = (a.raw ?? {}) as Record<string, unknown>
      lines.push(
        [
          a.event_at,
          a.is_first_touch,
          raw.kind ?? '',
          a.marketing_platform,
          a.utm_source,
          a.utm_medium,
          a.utm_campaign,
          a.communication_channel,
          e.enquiry_number,
          e.name,
          e.phone,
          e.email,
          e.qualification_status,
          e.project_or_product,
        ]
          .map(csvEscape)
          .join(','),
      )
    }

    return new NextResponse(lines.join('\n'), {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="lead-intelligence-${range.preset}.csv"`,
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
