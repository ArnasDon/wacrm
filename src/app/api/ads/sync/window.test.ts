import { expect, it } from 'vitest'
import { insightsWindowDays } from '@/lib/ads/sync'

const now = new Date('2026-12-16T09:00:00Z')
const days = (ago: number) => insightsWindowDays(new Date(+now - ago * 86_400_000).toISOString(), now)

it('asks for every day since the last good sync, plus the ones Meta still revises (OPS-003)', () => {
  expect(days(1)).toBe(4)
  expect(days(0.1)).toBe(4)
  expect(days(10)).toBe(13)
  expect(days(200)).toBe(90)
})
