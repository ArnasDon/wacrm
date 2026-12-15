import { describe, expect, it } from 'vitest'
import {
  formatFaqLocalReply,
  isSingleStrongFaqHit,
  isStrongRelevantFaqHit,
} from './faq-reply'

describe('isSingleStrongFaqHit', () => {
  it('rejects empty or tiny matches', () => {
    expect(isSingleStrongFaqHit([])).toBe(false)
    expect(isSingleStrongFaqHit(['too short'])).toBe(false)
  })

  it('accepts exactly one substantial paragraph', () => {
    const para = 'A'.repeat(40)
    expect(isSingleStrongFaqHit([para])).toBe(true)
    expect(isSingleStrongFaqHit([para, para])).toBe(false)
  })
})

describe('isStrongRelevantFaqHit', () => {
  it('rejects a long unrelated paragraph', () => {
    const para =
      'We open Monday to Friday and serve coffee in the lobby for visitors waiting for appointments and paperwork.'
    expect(isStrongRelevantFaqHit('dental implants pricing', [para])).toBe(
      false,
    )
  })

  it('accepts one paragraph that shares subject tokens', () => {
    const para =
      'Our dental implant packages are quoted after a clinical consultation.'
    expect(isStrongRelevantFaqHit('dental implants pricing', [para])).toBe(
      true,
    )
  })
})

describe('formatFaqLocalReply', () => {
  it('returns null when nothing usable', () => {
    expect(formatFaqLocalReply(['hi'])).toBeNull()
  })

  it('returns a single paragraph capped', () => {
    const para = 'Website redesign includes discovery, UX, and launch support.'
    expect(formatFaqLocalReply([para])).toBe(para)
  })

  it('joins multiple matches without exceeding the cap', () => {
    const a = 'Service A covers chatbots and WhatsApp automation for leads.'
    const b = 'Service B covers SEO and paid ads for lead generation campaigns.'
    const out = formatFaqLocalReply([a, b], 80)
    expect(out).toBeTruthy()
    expect(out!.length).toBeLessThanOrEqual(80)
    expect(out).toContain('Service A')
  })
})
