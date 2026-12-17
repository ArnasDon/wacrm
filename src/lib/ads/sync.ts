/**
 * Ads sync — pulls campaigns + daily spend from Meta and resolves the
 * ad ids captured by the WhatsApp webhook (migration 037) into the
 * campaign that paid for them.
 *
 * Two passes per `ad_accounts` row and a third per company, in this order:
 *
 *   1. Campaigns  — upsert every ACTIVE/PAUSED campaign. Runs first
 *      because pass 3 needs a campaign row to attach a resolved ad to.
 *   2. Insights    — upsert daily spend/impressions/clicks since the last
 *      good sync. Always re-covers the last few days because Meta revises
 *      a day's numbers for a short window after it ends; re-fetching is
 *      how those revisions reach us.
 *   3. Ad resolution — for every ad id on a contact that has no
 *      campaign yet, ask Meta what campaign it belongs to and backfill
 *      `contacts` and `attribution_events`. A contact does not say which
 *      ad account paid for it, so every account of the company is asked
 *      before the ad counts as a failed attempt. Capped per run: this is one
 *      Graph API call per ad, and a spike of new ads (a fresh campaign
 *      launch) should not turn one sync run into an unbounded loop
 *      against Meta's rate limits. Which ads are due — including how
 *      failures are retried and eventually abandoned — is decided by
 *      resolution-policy.ts.
 *
 * Idempotent throughout — `ad_campaigns` and `ad_metrics_daily` upsert
 * on their unique keys, so re-running for the same window overwrites
 * rather than duplicates.
 *
 * On clocks: no day is ever computed from the server's local time here.
 * See src/lib/ads/day-key.ts for the three timezones involved and which
 * one owns what.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { utcDayKey, utcDayKeyDaysAgo } from './day-key'
import { groupAdsByCampaignExternalId, selectAdsToResolve } from './resolution-policy'
import {
  extractMessagingStarted,
  fetchCampaignInsights,
  listCampaigns,
  resolveAd,
} from './meta'

// One Graph API call per unresolved ad per run. Bounds worst-case sync
// duration and Meta rate-limit exposure; the rest resolve on the next run.
const MAX_AD_RESOLUTIONS_PER_RUN = 25

// How many trailing days of insights to re-fetch on every run, to catch
// Meta's post-close-of-day revisions to recent spend. Four rather than
// three so the window still covers the edge day when the ad account's
// timezone and UTC disagree about which day it is.
const INSIGHTS_WINDOW_DAYS = 4

// A gap longer than this is not refilled: the cost of a pass has to be bounded.
const MAX_INSIGHTS_WINDOW_DAYS = 90

// Days asked for at once. Insights come per campaign and day, and the client
// stops following pages after a limit.
const INSIGHTS_CHUNK_DAYS = 30

/**
 * Trailing days of insights to ask for: the usual window, plus the days since
 * the last sync that finished well, so a stopped schedule leaves no hole.
 */
export function insightsWindowDays(lastGoodSync: string, now = new Date()): number {
  const gap = Math.ceil((now.getTime() - new Date(lastGoodSync).getTime()) / 86_400_000)
  return Math.min(INSIGHTS_WINDOW_DAYS + Math.max(gap - 1, 0), MAX_INSIGHTS_WINDOW_DAYS)
}

export interface SyncResult {
  adAccountId: string
  campaignsSynced: number
  metricsDaysSynced: number
  adsResolved: number
  adsFailed: number
  /**
   * Contacts attached to a campaign whose ad was ALREADY resolved on an
   * earlier run. Reported separately from `adsResolved` because it costs
   * no Graph call — and because a run that reads `resolved: 0,
   * backfilled: 12` is the signal that leads are arriving on ads we
   * already know, which is the normal steady state.
   */
  adsBackfilled: number
  error: string | null
}

interface AdAccountRow {
  id: string
  account_id: string
  platform: string
  external_id: string
  access_token_encrypted: string | null
  currency: string
  last_synced_at: string | null
  created_at: string
}

/** An account whose token can be read, with the result it is filling in. */
interface UsableAccount {
  row: AdAccountRow
  accessToken: string
  result: SyncResult
}

/**
 * Sync every Meta ad account for one CRM account, or every account when
 * `accountId` is omitted (the cron path). An account in `error` is tried
 * again: the status says how the last run ended, and only `disconnected`
 * leaves it out. Errors on one ad account never abort the others — each
 * result carries its own `error`, and the caller (the API route) decides
 * how to report a partial failure.
 */
export async function syncAllAdAccounts(
  db: SupabaseClient,
  accountId?: string,
): Promise<SyncResult[]> {
  let query = db
    .from('ad_accounts')
    .select('id, account_id, platform, external_id, access_token_encrypted, currency, last_synced_at, created_at')
    .eq('platform', 'meta')
    .neq('status', 'disconnected')
    .order('created_at')

  if (accountId) query = query.eq('account_id', accountId)

  const { data, error } = await query
  if (error) throw new Error(`Failed to list ad accounts: ${error.message}`)

  const companies = new Map<string, AdAccountRow[]>()
  for (const row of (data ?? []) as AdAccountRow[]) {
    companies.set(row.account_id, [...(companies.get(row.account_id) ?? []), row])
  }
  const results: SyncResult[] = []
  for (const rows of companies.values()) {
    results.push(...(await syncCompany(db, rows)))
  }
  return results
}

async function syncCompany(db: SupabaseClient, rows: AdAccountRow[]): Promise<SyncResult[]> {
  const results: SyncResult[] = []
  const usable: UsableAccount[] = []

  for (const row of rows) {
    const result: SyncResult = {
      adAccountId: row.id,
      campaignsSynced: 0,
      metricsDaysSynced: 0,
      adsResolved: 0,
      adsFailed: 0,
      adsBackfilled: 0,
      error: null,
    }
    results.push(result)

    if (!row.access_token_encrypted) {
      result.error = 'No access token stored for this ad account'
      continue
    }
    let accessToken: string
    try {
      accessToken = decrypt(row.access_token_encrypted)
    } catch {
      result.error = 'Stored access token could not be decrypted'
      continue
    }
    usable.push({ row, accessToken, result })

    try {
      result.campaignsSynced = await syncCampaigns(db, row, accessToken)
      result.metricsDaysSynced = await syncInsights(db, row, accessToken)
    } catch (err) {
      result.error = err instanceof Error ? err.message : 'Unknown sync error'
    }
  }

  if (usable.length > 0) {
    try {
      // An account that could not answer may be the one that knows the ad.
      await resolveUnresolvedAds(db, usable, results.every((result) => !result.error))
      // AFTER the resolution pass, so an ad resolved just now also gets
      // its older contacts attached in the same run.
      usable[0].result.adsBackfilled = await backfillResolvedAds(db, usable[0].row)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown sync error'
      for (const { result } of usable) result.error ??= message
    }
  }

  for (const result of results) {
    const { error } = await db
      .from('ad_accounts')
      .update(
        result.error
          ? { last_error: result.error, status: 'error' }
          : { last_synced_at: new Date().toISOString(), last_error: null, status: 'connected' },
      )
      .eq('id', result.adAccountId)
    if (error) result.error ??= `Failed to save the sync result: ${error.message}`
  }
  return results
}

/**
 * Attach contacts to campaigns whose ad was resolved on an EARLIER run.
 *
 * The resolution pass only writes `contacts.source_campaign_id` for the
 * ads it resolves in that same run, and `isDueForRetry` permanently
 * skips any ad that already has a campaign ("Non-null means done —
 * never retry"). Between those two rules there was no path at all for a
 * contact that arrives AFTER its ad was resolved: the ad is never
 * revisited, so nothing ever fills the contact in. The first lead on an
 * ad got attributed and every later one on the same ad stayed NULL
 * forever — a campaign's lead count froze at whatever it held the day
 * its ads were resolved, while the sync kept reporting success with
 * `adsResolved: 0` because, correctly, nothing was due.
 *
 * So the attach is its own pass, keyed off `ad_entities` rather than
 * off what this run happened to resolve. No Graph calls — it is a join
 * over data we already have.
 */
async function backfillResolvedAds(
  db: SupabaseClient,
  row: AdAccountRow,
): Promise<number> {
  // Contacts still waiting, and the ads they came from.
  const { data: pendingRows, error: pendingError } = await db
    .from('contacts')
    .select('source_ad_id')
    .eq('account_id', row.account_id)
    .not('source_ad_id', 'is', null)
    .is('source_campaign_id', null)
    .limit(500)
  if (pendingError) {
    throw new Error(`Failed to list contacts awaiting attribution: ${pendingError.message}`)
  }

  const adIds = Array.from(
    new Set(((pendingRows ?? []) as { source_ad_id: string }[]).map((c) => c.source_ad_id)),
  )
  if (adIds.length === 0) return 0

  // Only ads we have already resolved to one of our campaigns.
  const { data: entityRows, error: entityError } = await db
    .from('ad_entities')
    .select('ad_id, campaign_id')
    .eq('account_id', row.account_id)
    .in('ad_id', adIds)
    .not('campaign_id', 'is', null)
  if (entityError) {
    throw new Error(`Failed to load resolved ads: ${entityError.message}`)
  }

  const entities = (entityRows ?? []) as { ad_id: string; campaign_id: string }[]
  if (entities.length === 0) return 0

  const { data: campaignRows, error: campaignError } = await db
    .from('ad_campaigns')
    .select('id, external_id')
    .in('id', Array.from(new Set(entities.map((e) => e.campaign_id))))
  if (campaignError) {
    throw new Error(`Failed to load campaigns for backfill: ${campaignError.message}`)
  }

  // One UPDATE per campaign rather than per ad. The internal -> external
  // id translation lives in the policy module (pure, tested there).
  const adIdsByExternal = groupAdsByCampaignExternalId(
    entities.map((e) => ({ adId: e.ad_id, campaignId: e.campaign_id })),
    ((campaignRows ?? []) as { id: string; external_id: string }[]).map((c) => ({
      id: c.id,
      externalId: c.external_id,
    })),
  )

  let backfilled = 0
  for (const [externalId, ads] of adIdsByExternal) {
    // Same pair of tables the resolution pass writes: contacts drives
    // the /campaigns reports, attribution_events is the append-only log.
    const { data: updated, error: updateError } = await db
      .from('contacts')
      .update({ source_campaign_id: externalId })
      .eq('account_id', row.account_id)
      .in('source_ad_id', ads)
      .is('source_campaign_id', null)
      .select('id')
    if (updateError) {
      throw new Error(`Failed to backfill contact attribution: ${updateError.message}`)
    }
    backfilled += (updated ?? []).length

    await db
      .from('attribution_events')
      .update({ campaign_id: externalId })
      .eq('account_id', row.account_id)
      .in('ad_id', ads)
      .is('campaign_id', null)
  }

  return backfilled
}

/** Map of Meta campaign id -> our ad_campaigns.id, after upserting. */
async function syncCampaigns(
  db: SupabaseClient,
  row: AdAccountRow,
  accessToken: string,
): Promise<number> {
  const campaigns = await listCampaigns({ adAccountId: row.external_id, accessToken })
  if (campaigns.length === 0) return 0

  const now = new Date().toISOString()
  // One batched upsert rather than one per campaign: this used to be a
  // round trip per row, so an account with 50 campaigns paid 50
  // sequential waits before the insights pass even started.
  const { error } = await db.from('ad_campaigns').upsert(
    campaigns.map((c) => ({
      account_id: row.account_id,
      ad_account_id: row.id,
      external_id: c.id,
      name: c.name,
      objective: c.objective,
      effective_status: c.effective_status,
      daily_budget: c.daily_budget ? Number(c.daily_budget) / 100 : null,
      currency: row.currency,
      is_manual: false,
      updated_at: now,
    })),
    { onConflict: 'ad_account_id,external_id' },
  )
  if (error) {
    throw new Error(`Failed to upsert campaigns: ${error.message}`)
  }

  return campaigns.length
}

async function syncInsights(
  db: SupabaseClient,
  row: AdAccountRow,
  accessToken: string,
): Promise<number> {
  // UTC, not the server's local day: this runs on a UTC host in
  // production and on a laptop in development, and an ambiguous window
  // is how edge days go missing. The dates we *store* come from Meta's
  // own `date_start` (the ad account's timezone) — this only bounds what
  // we ask for, which is why a slightly generous window is the right
  // call rather than a precise one.
  const insights: Awaited<ReturnType<typeof fetchCampaignInsights>> = []
  // Never synced: from the day it was connected.
  let pending = insightsWindowDays(row.last_synced_at ?? row.created_at)
  while (pending > 0) {
    const rest = Math.max(pending - INSIGHTS_CHUNK_DAYS, 0)
    insights.push(...(await fetchCampaignInsights({
      adAccountId: row.external_id,
      accessToken,
      since: utcDayKeyDaysAgo(pending - 1),
      until: rest === 0 ? utcDayKey(new Date()) : utcDayKeyDaysAgo(rest),
    })))
    pending = rest
  }
  if (insights.length === 0) return 0

  // Insights reference campaigns by Meta's external_id; ad_metrics_daily
  // needs our internal ad_campaigns.id (the FK), so resolve the map once
  // rather than a query per row.
  const { data: campaignRows, error: campaignsError } = await db
    .from('ad_campaigns')
    .select('id, external_id')
    .eq('ad_account_id', row.id)
  if (campaignsError) {
    throw new Error(`Failed to load campaigns for metrics: ${campaignsError.message}`)
  }
  const campaignIdByExternal = new Map(
    ((campaignRows ?? []) as { id: string; external_id: string }[]).map((c) => [
      c.external_id,
      c.id,
    ]),
  )

  const now = new Date().toISOString()
  const rows = []
  for (const insight of insights) {
    const campaignId = campaignIdByExternal.get(insight.campaign_id)
    if (!campaignId) {
      // Insight for a campaign our campaigns pass didn't see this run
      // (e.g. it just went ARCHIVED). Skip rather than fail the whole
      // sync — it'll pick up once the campaign reappears as
      // ACTIVE/PAUSED, or never matters again if it's truly retired.
      continue
    }

    rows.push({
      account_id: row.account_id,
      campaign_id: campaignId,
      // Meta's own day, in the ad account's timezone. Never computed
      // here — see the window comment above.
      date: insight.date_start,
      spend: Number(insight.spend) || 0,
      impressions: Number(insight.impressions) || 0,
      clicks: Number(insight.clicks) || 0,
      messaging_started: extractMessagingStarted(insight.actions),
      currency: row.currency,
      origin: 'api',
      raw: insight,
      updated_at: now,
    })
  }

  if (rows.length === 0) return 0

  // Batched for the same reason as the campaigns pass: insights are per
  // campaign *per day*, so a row-at-a-time loop was the single biggest
  // source of round trips in the whole sync.
  const { error } = await db
    .from('ad_metrics_daily')
    .upsert(rows, { onConflict: 'campaign_id,date' })
  if (error) {
    throw new Error(`Failed to upsert daily metrics: ${error.message}`)
  }

  return rows.length
}

async function resolveUnresolvedAds(
  db: SupabaseClient,
  accounts: UsableAccount[],
  /** Whether every account of the company could be asked. */
  conclusive: boolean,
): Promise<void> {
  const companyId = accounts[0].row.account_id
  // Ad ids the webhook has seen but never resolved to a campaign,
  // scoped to this account. Sourced from contacts.source_ad_id
  // (migration 037) rather than attribution_events, since that's what
  // ultimately needs source_campaign_id filled in for reporting.
  const { data: unresolvedContacts, error: contactsError } = await db
    .from('contacts')
    .select('source_ad_id')
    .eq('account_id', companyId)
    .not('source_ad_id', 'is', null)
    .is('source_campaign_id', null)
    .limit(500)
  if (contactsError) {
    throw new Error(`Failed to list unresolved ads: ${contactsError.message}`)
  }

  const adIds = Array.from(
    new Set(
      ((unresolvedContacts ?? []) as { source_ad_id: string }[]).map((c) => c.source_ad_id),
    ),
  )
  if (adIds.length === 0) return

  // What we already know about these ads. Crucially this is *not* a
  // "have we seen it before" check any more: a row exists after a
  // failure too, and treating that as final made every transient error
  // permanent. selectAdsToResolve decides using attempts + backoff.
  const { data: seenRows, error: seenError } = await db
    .from('ad_entities')
    .select('ad_id, campaign_id, attempts, last_attempt_at')
    .eq('account_id', companyId)
    .in('ad_id', adIds)
  if (seenError) throw new Error(`Failed to load ad attempts: ${seenError.message}`)

  const seenByAdId = new Map(
    (
      (seenRows ?? []) as {
        ad_id: string
        campaign_id: string | null
        attempts: number | null
        last_attempt_at: string | null
      }[]
    ).map((r) => [r.ad_id, r]),
  )

  const now = new Date()
  const toResolve = selectAdsToResolve({
    candidates: adIds.map((adId) => {
      const seen = seenByAdId.get(adId)
      return {
        adId,
        campaignId: seen?.campaign_id ?? null,
        attempts: seen?.attempts ?? 0,
        lastAttemptAt: seen?.last_attempt_at ? new Date(seen.last_attempt_at) : null,
      }
    }),
    now,
    max: MAX_AD_RESOLUTIONS_PER_RUN,
  })

  for (const adId of toResolve) {
    const attemptsSoFar = seenByAdId.get(adId)?.attempts ?? 0
    const attemptedAt = new Date().toISOString()
    const { match, info, message } = await askEveryAccount(db, accounts, adId)

    const { error: saveError } = await db.from('ad_entities').upsert(
      {
        account_id: companyId,
        ad_account_id: (match?.account ?? accounts[0]).row.id,
        ad_id: adId,
        ...(info && { ad_name: info.adName, adset_id: info.adsetId, adset_name: info.adsetName }),
        campaign_id: match?.campaignRowId ?? null,
        last_error: match ? null : message,
        attempts: match || conclusive ? attemptsSoFar + 1 : attemptsSoFar,
        last_attempt_at: attemptedAt,
        // Only a real resolution stamps this; `last_attempt_at` is
        // what "we tried" means now.
        resolved_at: match ? attemptedAt : null,
      },
      { onConflict: 'account_id,ad_id' },
    )
    if (saveError) throw new Error(`Failed to save ad resolution: ${saveError.message}`)
    if (!match) {
      accounts[0].result.adsFailed += 1
      continue
    }

    // Both tables: contacts is what the /campaigns reports read, and
    // attribution_events is the append-only log that migration 037's
    // idx_attribution_events_unresolved exists to scan.
    const contacts = await db
      .from('contacts')
      .update({ source_campaign_id: info.campaignId })
      .eq('account_id', companyId)
      .eq('source_ad_id', adId)
    const events = await db
      .from('attribution_events')
      .update({ campaign_id: info.campaignId })
      .eq('account_id', companyId)
      .eq('ad_id', adId)
      .is('campaign_id', null)
    const failure = contacts.error ?? events.error
    if (failure) throw new Error(`Failed to attribute contacts: ${failure.message}`)
    match.account.result.adsResolved += 1
  }
}

/** Asks each account about an ad until one gives a campaign this company has. */
async function askEveryAccount(db: SupabaseClient, accounts: UsableAccount[], adId: string) {
  let info: Awaited<ReturnType<typeof resolveAd>> | null = null
  let message = 'Unknown error resolving ad'
  for (const { accessToken } of accounts) {
    let answer: Awaited<ReturnType<typeof resolveAd>>
    try {
      answer = await resolveAd({ adId, accessToken })
    } catch (err) {
      if (!info && err instanceof Error) message = err.message
      continue
    }
    info = answer
    message = 'Ad resolved but its campaign is not synced yet'
    if (!answer.campaignId) continue

    // The token of one account can often read the ads of another: the campaign
    // decides whose it is.
    const { data, error } = await db
      .from('ad_campaigns')
      .select('id, ad_account_id')
      .in('ad_account_id', accounts.map(({ row }) => row.id))
      .eq('external_id', answer.campaignId)
      .limit(1)
      .maybeSingle()
    if (error) throw new Error(`Failed to look up the campaign of an ad: ${error.message}`)
    if (!data) continue
    const account = accounts.find(({ row }) => row.id === data.ad_account_id)!
    return { match: { account, campaignRowId: data.id as string }, info: answer, message }
  }
  return { match: null, info, message }
}
