import { expect, it } from 'vitest'
import { estimateMinutes } from './summary-run'

const now = Date.parse('2026-12-17T12:30:00Z')
const row = {
  missing: 0, outdated: 0, pending: 0, ahead: 0, started_at: null, stopped_at: null,
  done: null, failed: null, cancelled: null, last_error: null,
}

it.each([
  ['nada pendiente', {}, 0],
  ['antes de empezar, cuatro por minuto', { missing: 12, outdated: 30 }, 11],
  ['las que van delante también cuentan', { missing: 12, outdated: 30, ahead: 38 }, 20],
  ['nunca menos de un minuto', { missing: 1 }, 1],
  ['recién empezada, sin muestra suficiente', { pending: 40, done: 3, started_at: '2026-12-17T12:00:00Z' }, 10],
  ['con muestra, al ritmo que lleva', { pending: 40, done: 20, started_at: '2026-12-17T12:00:00Z' }, 60],
  ['una anterior terminada no marca el ritmo', { missing: 8, done: 20, started_at: '2026-12-10T12:00:00Z' }, 2],
])('%s', (_name, fields, minutes) => {
  expect(estimateMinutes({ ...row, ...fields }, now)).toBe(minutes)
})
