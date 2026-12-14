/**
 * Lead Intelligence counting rules (avoid inflation):
 *
 * - websiteConversations / whatsappConversations: distinct conversations
 *   by channel with created_at or last_message_at in range.
 * - uniqueContacts: distinct non-null contact_id on those conversations.
 * - newIdentifiableLeads: contacts created in range that have phone or email
 *   (excludes anonymous Website visitor shells).
 * - returningLeads: distinct contacts with attribution raw.kind =
 *   website_form_return (or is_first_touch=false on website) in range.
 * - enquiries*: distinct enquiry rows by created_at + qualification_status.
 * - aiHandled: conversations with ≥1 ai_generated message in range.
 * - humanHandled: conversations with assigned_agent_id set (active human).
 * - handovers: conversations with ai_autoreply_disabled = true updated in range.
 * - crmSuccess / crmFailure: crm delivery outbox by status in range.
 */

export type LeadIntelRange = {
  fromIso: string
  toIso: string
  timezone: string
  preset: string
}

export const DEFAULT_LEAD_INTEL_TZ = 'Asia/Kolkata'

/** Convert account-local calendar day bounds to UTC ISO [from, to). */
export function resolveLeadIntelRange(opts: {
  preset?: string | null
  from?: string | null
  to?: string | null
  timezone?: string | null
}): LeadIntelRange {
  const timezone = opts.timezone?.trim() || DEFAULT_LEAD_INTEL_TZ
  const preset = (opts.preset || 'last_7_days').trim()

  const ymdInTz = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d)

  const now = new Date()
  const todayYmd = ymdInTz(now)
  let fromYmd = todayYmd
  let toYmd = todayYmd

  if (preset === 'today') {
    fromYmd = todayYmd
    toYmd = todayYmd
  } else if (preset === 'yesterday') {
    fromYmd = ymdInTz(new Date(now.getTime() - 86400000))
    toYmd = fromYmd
  } else if (preset === 'last_30_days') {
    fromYmd = ymdInTz(new Date(now.getTime() - 29 * 86400000))
    toYmd = todayYmd
  } else if (preset === 'custom' && opts.from && opts.to) {
    fromYmd = opts.from.slice(0, 10)
    toYmd = opts.to.slice(0, 10)
  } else {
    fromYmd = ymdInTz(new Date(now.getTime() - 6 * 86400000))
    toYmd = todayYmd
  }

  const fromIso = zonedDayStartUtc(fromYmd, timezone)
  const toExclusiveYmd = addOneCalendarDay(toYmd)
  const toIso = zonedDayStartUtc(toExclusiveYmd, timezone)

  return { fromIso, toIso, timezone, preset }
}

function addOneCalendarDay(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + 1))
  return dt.toISOString().slice(0, 10)
}

function zonedDayStartUtc(ymd: string, timeZone: string): string {
  // Binary-search UTC instant whose local YMD in timeZone is ymd at 00:00.
  let lo = Date.parse(`${ymd}T00:00:00.000Z`) - 36 * 3600 * 1000
  let hi = Date.parse(`${ymd}T00:00:00.000Z`) + 36 * 3600 * 1000
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
  for (let i = 0; i < 40; i++) {
    const mid = Math.floor((lo + hi) / 2)
    const parts = Object.fromEntries(
      fmt.formatToParts(new Date(mid)).map((p) => [p.type, p.value]),
    )
    const localYmd = `${parts.year}-${parts.month}-${parts.day}`
    const localSec =
      Number(parts.hour) * 3600 +
      Number(parts.minute) * 60 +
      Number(parts.second === '24' ? 0 : parts.second)
    if (localYmd < ymd || (localYmd === ymd && localSec > 0)) hi = mid
    else if (localYmd > ymd) lo = mid
    else {
      // localYmd === ymd && localSec === 0
      return new Date(mid).toISOString()
    }
  }
  return new Date(lo).toISOString()
}

export function bucketMarketingPlatform(raw: string | null | undefined): string {
  const v = (raw || '').toLowerCase().trim()
  if (!v || v === 'direct') return 'direct'
  if (v.includes('google') || v === 'gclid') return 'google_ads'
  if (
    v.includes('meta') ||
    v.includes('facebook') ||
    v.includes('instagram') ||
    v === 'fbclid'
  )
    return 'meta_ads'
  if (v.includes('organic') || v === 'seo') return 'organic'
  if (v.includes('referral') || v.includes('referrer')) return 'referral'
  return 'other'
}
