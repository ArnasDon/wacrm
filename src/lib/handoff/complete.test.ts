import { describe, expect, it } from 'vitest'
import { fallbackLine } from './complete'
import { buildSystemPrompt, HANDOFF_SENTINEL } from '@/lib/ai/defaults'
describe('handoff instructions and fallback', () => {
  it('keeps the handoff marker and payment safeguards in automatic mode', () => {
    const p = buildSystemPrompt({ userPrompt: null, mode: 'auto_reply' })
    expect(p).toContain(HANDOFF_SENTINEL)
    expect(p).toContain('Never suggest a person in ordinary conversation')
    expect(p).toContain('Never say payment was received')
    expect(p).toContain('Comfort an upset customer')
  })
  it('provides a short fallback in English and Swahili', () => {
    expect(fallbackLine([{ role: 'user', content: 'Can I talk to someone?' }])).not.toContain('shortly')
    expect(fallbackLine([{ role: 'user', content: 'Naomba niongee na mtu' }])).toContain('timu')
  })
})
