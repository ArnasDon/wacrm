// Centralised date helpers so every screen agrees on what "today" and a "day
// boundary" mean. Days are the BUSINESS's (lib/i18n/time-zone), not those of
// whatever runs the code: a browser abroad and one at the office have to file
// a message under the same day. The figures are cut by day in the database,
// with the same zone (migration 084).

import { dayKey, fromWallTime } from '@/lib/i18n/time-zone'

const keyDaysBefore = (key: string, days: number): string =>
  new Date(Date.parse(`${key}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)

export function daysAgoStart(days: number): Date {
  return fromWallTime(`${keyDaysBefore(dayKey(new Date()), days)}T00:00:00`)
}

/** Date-only key (YYYY-MM-DD) for bucketing rows by calendar day. */
export function localDayKey(d: Date | string): string {
  return dayKey(typeof d === 'string' ? new Date(d) : d)
}
