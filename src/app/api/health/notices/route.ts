import { withRoute } from '@/lib/auth/guard'
import { getHealth } from '@/lib/observability/health'

const STALE_ADS_MS = 48 * 3600_000

export interface Notice {
  code: 'compat_bridge_open' | 'operations_alert' | 'ads_sync_stale'
  detail?: string
}

/**
 * What an owner should know without opening a log. The state of the
 * installation goes only to the company that operates it
 * (`OPERATOR_ACCOUNT_ID`): for the others it means nothing.
 */
export const GET = withRoute({ minRole: 'owner' }, async (ctx) => {
  const notices: Notice[] = []
  if (process.env.OPERATOR_ACCOUNT_ID && ctx.accountId === process.env.OPERATOR_ACCOUNT_ID) {
    const health = await getHealth()
    if (health.snapshot?.compat_bridge_open) notices.push({ code: 'compat_bridge_open' })
    if (health.alerts.length > 0) {
      notices.push({ code: 'operations_alert', detail: health.alerts.map(({ code }) => code).join(', ') })
    }
  }

  const { data, error } = await ctx.supabase
    .from('ad_accounts')
    .select('last_synced_at, created_at')
    .eq('account_id', ctx.accountId)
    .eq('platform', 'meta')
    .neq('status', 'disconnected')
  if (error) throw error
  const stale = data.some((row) => Date.now() - Date.parse(row.last_synced_at ?? row.created_at) > STALE_ADS_MS)
  if (stale) notices.push({ code: 'ads_sync_stale' })

  return Response.json({ notices }, { headers: { 'Cache-Control': 'private, no-store' } })
})
