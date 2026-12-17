export const DEFAULT_TIME_ZONE = 'America/Lima'

/** Minutes since midnight on the clock of `timeZone`. */
export function minutesOfDay(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(at)
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0)
  return read('hour') * 60 + read('minute')
}

/** Whether `at` falls in "HH:mm-HH:mm". Ranges may cross midnight ("18:00-09:00"). */
export function isWithinHours(range: string, at: Date, timeZone: string): boolean {
  const [from, to] = range.split('-')
  if (!from || !to) return false
  const parse = (s: string) => {
    const [h, m] = s.split(':').map(Number)
    return (h || 0) * 60 + (m || 0)
  }
  const now = minutesOfDay(at, timeZone)
  const start = parse(from)
  const end = parse(to)
  return start <= end ? now >= start && now < end : now >= start || now < end
}
