import { describe, expect, it } from 'vitest'
import { reminderSlot, validHours, type HandoffHours } from './hours'
const hours: HandoffHours = { timezone: 'Africa/Nairobi', reminder_minutes: 30, hours: {
  mon: { open: '09:00', close: '17:00' }, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null,
} }
describe('handoff business hours', () => {
  it('uses local opening time and 30 minute slots', () => {
    expect(reminderSlot(hours, new Date('2026-12-28T05:59:00Z'))).toBeNull()
    expect(reminderSlot(hours, new Date('2026-12-28T06:00:00Z'))).toEqual({ date: '2026-12-28', slot: 0 })
    expect(reminderSlot(hours, new Date('2026-12-28T06:31:00Z'))).toEqual({ date: '2026-12-28', slot: 1 })
    expect(reminderSlot(hours, new Date('2026-12-28T14:00:00Z'))).toBeNull()
    expect(reminderSlot(hours, new Date('2026-12-29T07:00:00Z'))).toBeNull()
  })
  it('supports overnight opening and custom intervals', () => {
    const overnight = { ...hours, reminder_minutes: 60, hours: { ...hours.hours, mon: { open: '22:00', close: '02:00' } } }
    expect(reminderSlot(overnight, new Date('2026-12-28T20:15:00Z'))).toEqual({ date: '2026-12-28', slot: 1 })
    expect(reminderSlot(overnight, new Date('2026-12-28T23:00:00Z'))).toBeNull()
  })
  it('rejects invalid zones and intervals', () => {
    expect(validHours({ ...hours, timezone: 'Not/AZone' })).toBe(false)
    expect(validHours({ ...hours, reminder_minutes: 0 })).toBe(false)
    expect(validHours({ ...hours, hours: { ...hours.hours, mon: { open: '09:00', close: '09:00' } } })).toBe(false)
  })
  it('follows local time through daylight saving changes', () => {
    const ny = { ...hours, timezone: 'America/New_York' }
    expect(reminderSlot(ny, new Date('2026-03-09T13:00:00Z'))?.slot).toBe(0)
    expect(reminderSlot(ny, new Date('2026-03-02T14:00:00Z'))?.slot).toBe(0)
  })
})
