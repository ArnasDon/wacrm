import { describe, expect, it } from 'vitest'
import { isWithinHours, minutesOfDay } from './engine-time'

const LIMA = 'America/Lima' // UTC-5 todo el año

describe('la hora es la de la empresa, no la del servidor (BIZ-009)', () => {
  it('lee el reloj de la zona, también a medianoche', () => {
    expect(minutesOfDay(new Date('2026-12-16T05:00:00Z'), LIMA)).toBe(0)
    expect(minutesOfDay(new Date('2026-12-16T05:00:00Z'), 'UTC')).toBe(300)
  })

  it.each([
    ['09:00-18:00', '2026-12-16T14:00:00Z', true], // 09:00
    ['09:00-18:00', '2026-12-16T23:00:00Z', false], // 18:00
    ['18:00-09:00', '2026-12-16T18:00:00Z', false], // 13:00, en plena jornada
    ['18:00-09:00', '2026-12-16T23:00:00Z', true], // 18:00
    ['18:00-09:00', '2026-12-16T13:59:00Z', true], // 08:59
  ])('%s a las %s → %s', (range, at, expected) => {
    expect(isWithinHours(range, new Date(at), LIMA)).toBe(expected)
  })

  it('sigue el cambio de hora', () => {
    const madrid = 'Europe/Madrid'
    expect(isWithinHours('09:00-10:00', new Date('2026-01-15T08:30:00Z'), madrid)).toBe(true)
    expect(isWithinHours('09:00-10:00', new Date('2026-07-15T08:30:00Z'), madrid)).toBe(false)
    expect(isWithinHours('09:00-10:00', new Date('2026-07-15T07:30:00Z'), madrid)).toBe(true)
  })

  it('una franja mal escrita no coincide', () => {
    expect(isWithinHours('mañana', new Date(), LIMA)).toBe(false)
  })
})
