import { describe, expect, it } from 'vitest'
import { buildSystemPrompt, DEFAULT_BUSINESS_PROMPT, HANDOFF_SENTINEL } from './defaults'

describe('buildSystemPrompt', () => {
  it.each(['draft', 'auto_reply'] as const)('uses a neutral base in %s mode', (mode) => {
    const prompt = buildSystemPrompt({ userPrompt: '  ', knowledge: [' ', ''], mode })
    expect(prompt).toContain(DEFAULT_BUSINESS_PROMPT)
    expect(prompt).toContain('No business information has been provided yet')
    expect(prompt).toContain('Reply in the customer’s language')
    expect(prompt).toContain('Cannot confirm anything about the business'.toLowerCase())
  })

  it('uses saved business information and retrieved knowledge when available', () => {
    const prompt = buildSystemPrompt({
      userPrompt: '  Example Shop sells notebooks.  ',
      knowledge: [' ', '  Returns are accepted within 14 days.  '],
      mode: 'auto_reply',
    })
    expect(prompt).toContain('Example Shop sells notebooks.')
    expect(prompt).toContain('Returns are accepted within 14 days.')
    expect(prompt).not.toContain('No business information has been provided yet')
  })

  it('recognizes knowledge alone as business information', () => {
    const prompt = buildSystemPrompt({ userPrompt: null, knowledge: ['Open on Monday.'], mode: 'draft' })
    expect(prompt).toContain('Open on Monday.')
    expect(prompt).not.toContain('No business information has been provided yet')
  })

  it('preserves explicit handoff without requiring it for missing information', () => {
    const automatic = buildSystemPrompt({ userPrompt: null, mode: 'auto_reply' })
    const draft = buildSystemPrompt({ userPrompt: null, mode: 'draft' })
    expect(automatic).toContain(HANDOFF_SENTINEL)
    expect(automatic).toContain('Never suggest a person in ordinary conversation')
    expect(draft).not.toContain(HANDOFF_SENTINEL)
  })
})
