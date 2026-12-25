export type DayHours = { open: string; close: string } | null
export type WeekHours = Record<string, DayHours>
export interface HandoffHours { timezone: string; hours: WeekHours; reminder_minutes: number }
const days = ['mon','tue','wed','thu','fri','sat','sun']
const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/
export function validHours(value: unknown): value is HandoffHours {
  if (!value || typeof value !== 'object') return false
  const v = value as HandoffHours
  if (typeof v.timezone !== 'string' || !v.timezone) return false
  try { new Intl.DateTimeFormat('en', { timeZone: v.timezone }).format() } catch { return false }
  return Number.isInteger(v.reminder_minutes) && v.reminder_minutes >= 1 &&
    v.reminder_minutes <= 1440 && !!v.hours &&
    days.every(d => { const h = v.hours[d]; return h === null ||
      (!!h && typeof h.open === 'string' && typeof h.close === 'string' &&
        time.test(h.open) && time.test(h.close) && h.open !== h.close) })
}

// Slots follow local wall time. An overnight interval belongs to its opening date.
export function reminderSlot(settings: HandoffHours, now: Date): { date: string; slot: number } | null {
  if (!validHours(settings)) return null
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: settings.timezone, weekday: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23' }).formatToParts(now)
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]))
  const day = days.indexOf(p.weekday.toLowerCase())
  const current = Number(p.hour) * 60 + Number(p.minute)
  const minutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3))
  const today = settings.hours[days[day]]
  const date = p.year + '-' + p.month + '-' + p.day
  if (today) {
    const start = minutes(today.open), end = minutes(today.close)
    if (current >= start && (end < start || current < end))
      return { date, slot: Math.floor((current - start) / settings.reminder_minutes) }
  }
  const previous = settings.hours[days[(day + 6) % 7]]
  if (previous) {
    const start = minutes(previous.open), end = minutes(previous.close)
    if (end < start && current < end) {
      const d = new Date(date + 'T00:00:00Z')
      d.setUTCDate(d.getUTCDate() - 1)
      return { date: d.toISOString().slice(0, 10),
        slot: Math.floor((1440 + current - start) / settings.reminder_minutes) }
    }
  }
  return null
}

