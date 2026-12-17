/**
 * Pure campaign math — no Supabase, no fetch. The sums come from the database
 * (`campaign_report`); this module only does the arithmetic on top.
 */

/**
 * Cost per unit (per lead, per conversation started, ...). Null — not
 * Infinity or 0 — when there's nothing to divide by, so the UI can
 * render "n/d" instead of a misleading number. A campaign with real
 * spend but zero leads is exactly the case worth flagging, not hiding
 * behind a 0.
 */
export function costPerUnit(spend: number, count: number): number | null {
  if (!Number.isFinite(spend) || !Number.isFinite(count) || count <= 0) {
    return null
  }
  return spend / count
}
