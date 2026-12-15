import { describe, expect, it } from 'vitest'
import {
  capKnowledgeExcerpts,
  isLightFollowUp,
  shouldRetrieveKnowledge,
} from './knowledge-policy'

describe('capKnowledgeExcerpts', () => {
  it('keeps all excerpts under budget', () => {
    expect(capKnowledgeExcerpts(['aaa', 'bbb'], 100)).toEqual(['aaa', 'bbb'])
  })

  it('drops later excerpts when over budget', () => {
    const a = 'a'.repeat(100)
    const b = 'b'.repeat(100)
    expect(capKnowledgeExcerpts([a, b], 120)).toEqual([a])
  })

  it('truncates a final excerpt when partial room remains', () => {
    const a = 'a'.repeat(50)
    const b = 'b'.repeat(400)
    const out = capKnowledgeExcerpts([a, b], 200)
    expect(out).toHaveLength(2)
    expect(out[0]).toBe(a)
    expect(out[1].endsWith('…')).toBe(true)
    expect(out.join('').length).toBeLessThanOrEqual(201)
  })
})

describe('shouldRetrieveKnowledge', () => {
  it('skips when website identity is not ready', () => {
    expect(
      shouldRetrieveKnowledge({
        queryText: 'What are your website prices?',
        identityReady: false,
      }),
    ).toBe(false)
  })

  it('skips light follow-ups and bare URLs', () => {
    expect(shouldRetrieveKnowledge({ queryText: 'yes' })).toBe(false)
    expect(
      shouldRetrieveKnowledge({ queryText: 'https://example.com' }),
    ).toBe(false)
  })

  it('retrieves for real questions when identity ready', () => {
    expect(
      shouldRetrieveKnowledge({
        queryText: 'What does your chatbot automation include?',
        identityReady: true,
      }),
    ).toBe(true)
  })
})

describe('isLightFollowUp', () => {
  it('treats short yes/no as light', () => {
    expect(isLightFollowUp('ok')).toBe(true)
    expect(isLightFollowUp('Thanks')).toBe(true)
  })

  it('does not treat a real brief as light', () => {
    expect(isLightFollowUp('redesign looking for leads and sales')).toBe(false)
  })
})
