// Centralised date helpers for the dashboard so every chart / card
// agrees on what "today", "day boundary", and "day of week" mean.
// Days are the BUSINESS's (lib/i18n/time-zone), not those of whatever
// runs the code: the same helpers run in the browser and on a server
// whose clock is UTC, and both have to file a message under the same day.

import { dayKey, fromWallTime } from '@/lib/i18n/time-zone'

const keyDaysBefore = (key: string, days: number): string =>
  new Date(Date.parse(`${key}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)

export function startOfLocalDay(d: Date = new Date()): Date {
  return fromWallTime(`${dayKey(d)}T00:00:00`)
}

export function daysAgoStart(days: number): Date {
  return fromWallTime(`${keyDaysBefore(dayKey(new Date()), days)}T00:00:00`)
}

/** The first instant of the current month. */
export function startOfLocalMonth(d: Date = new Date()): Date {
  return fromWallTime(`${dayKey(d).slice(0, 7)}-01T00:00:00`)
}

/** Date-only key (YYYY-MM-DD) for bucketing rows by calendar day. */
export function localDayKey(d: Date | string): string {
  return dayKey(typeof d === 'string' ? new Date(d) : d)
}

/**
 * Inclusive list of day keys spanning the last `n` days, in
 * chronological order. Useful for seeding chart buckets so days with
 * zero activity still render a 0-point in the line.
 */
export function lastNDayKeys(n: number): string[] {
  const today = dayKey(new Date())
  return Array.from({ length: n }, (_, i) => keyDaysBefore(today, n - 1 - i))
}

/**
 * ISO day-of-week where 0 = Monday … 6 = Sunday. JavaScript's native
 * getDay() uses 0 = Sunday which is awkward for most business charts.
 */
export function mondayIndex(d: Date): number {
  const jsDow = new Date(`${dayKey(d)}T00:00:00Z`).getUTCDay() // 0..6 with Sunday=0
  return (jsDow + 6) % 7
}

export const DOW_SHORT_MON_FIRST = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
