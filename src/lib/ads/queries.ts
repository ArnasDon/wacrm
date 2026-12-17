/**
 * Client-side loader for the /campaigns page. The database adds everything up
 * (`campaign_report`, migration 084) with the caller's permissions and the
 * account's calendar; this only works out the ratios.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { currencyCode, type Money } from '@/lib/currency'
import { costPerUnit } from './metrics'
import { computeRoi, roiIsComparable } from './roi'

type DB = SupabaseClient

export interface CampaignRow {
  id: string
  name: string
  platform: 'meta' | 'google' | 'other'
  effectiveStatus: string | null
  currency: string
  isManual: boolean
  /** One amount per currency: a campaign's spend can carry more than one
   *  when its ad account changed currency along the way. */
  spend: Money[]
  impressions: number
  clicks: number
  /** Meta's own count; null when the platform doesn't report it. */
  messagingStarted: number | null
  /** Contacts the CRM attributes to this campaign, created in range. */
  leads: number
  costPerLead: number | null
  /** Value of won deals attributed to this campaign, closed in range. */
  revenue: Money[]
  dealsWon: number
  roi: number | null
  roas: number | null
  /** False when spend and sales are in different currencies — there's no FX
   *  conversion, so ROI/ROAS would silently mix them if shown as a number.
   *  The page shows a warning instead. */
  roiComparable: boolean
}

export interface CampaignsResult {
  campaigns: CampaignRow[]
  /** Whether any ad account is connected at all — distinct from an
   *  empty `campaigns` list, which the page needs to tell "connect an
   *  account" from "no campaigns matched this range" apart. */
  hasAdAccounts: boolean
}

/** A row of `campaign_report`. */
interface ReportRow {
  id: string
  name: string
  platform: CampaignRow['platform']
  effective_status: string | null
  currency: string
  is_manual: boolean
  spend: Money[]
  impressions: number
  clicks: number
  messaging_started: number | null
  leads: number
  deals_won: number
  revenue: Money[]
}

/**
 * Spend by days of the account's calendar, leads and sales by instant. A deal
 * can close months after its contact arrived: revenue counts every sale in
 * range, whenever the lead came in.
 */
export async function loadCampaigns(
  db: DB,
  range: { since: Date; until: Date },
): Promise<CampaignsResult> {
  const [accounts, report] = await Promise.all([
    db.from('ad_accounts').select('id', { count: 'exact', head: true }),
    db.rpc('campaign_report', { p_since: range.since.toISOString(), p_until: range.until.toISOString() }),
  ])
  if (accounts.error) throw new Error(`Failed to load ad accounts: ${accounts.error.message}`)
  if (report.error) throw new Error(`Failed to load campaigns: ${report.error.message}`)

  const campaigns = ((report.data ?? []) as ReportRow[]).map((row): CampaignRow => {
    const currency = currencyCode(row.currency)
    const comparable = roiIsComparable(row.spend, row.revenue)
    const spend = row.spend.length > 0 ? row.spend : [{ currency, value: 0 }]
    const { roi, roas } = comparable
      ? computeRoi({ spend: spend[0].value, revenue: row.revenue[0]?.value ?? 0 })
      : { roi: null, roas: null }
    return {
      id: row.id,
      name: row.name,
      platform: row.platform,
      effectiveStatus: row.effective_status,
      currency,
      isManual: row.is_manual,
      spend,
      impressions: row.impressions,
      clicks: row.clicks,
      messagingStarted: row.messaging_started,
      leads: row.leads,
      costPerLead: spend.length === 1 ? costPerUnit(spend[0].value, row.leads) : null,
      revenue: row.revenue,
      dealsWon: row.deals_won,
      roi,
      roas,
      roiComparable: comparable,
    }
  })
  return { campaigns, hasAdAccounts: (accounts.count ?? 0) > 0 }
}
