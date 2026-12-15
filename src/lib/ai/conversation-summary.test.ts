import { describe, expect, it } from 'vitest'
import {
  buildExtractiveSummary,
  prependSummaryToMessages,
  SUMMARY_CHAR_BUDGET,
} from './conversation-summary'

describe('buildExtractiveSummary', () => {
  it('captures customer asks and assistant answers from older turns', () => {
    const summary = buildExtractiveSummary(
      [
        {
          sender_type: 'customer',
          content_text: 'Do you offer dental implants?',
        },
        {
          sender_type: 'bot',
          content_text: 'Yes, we offer dental implant procedures.',
        },
        {
          sender_type: 'agent',
          content_text: 'We can schedule a consult next Tuesday.',
        },
      ],
      null,
    )
    expect(summary).toMatch(/Customer asked/i)
    expect(summary).toMatch(/dental implant/i)
    expect(summary).toMatch(/Human agent/i)
    expect(summary).toMatch(/Assistant:/i)
  })

  it('stays within the char budget when folding many turns', () => {
    const older = Array.from({ length: 40 }, (_, i) => ({
      sender_type: 'customer' as const,
      content_text: `Requirement number ${i}: custom stainless steel brackets with precise tolerances and finish notes.`,
    }))
    const summary = buildExtractiveSummary(older, 'Prior summary head about earlier enquiry.')
    expect(summary.length).toBeLessThanOrEqual(SUMMARY_CHAR_BUDGET)
    expect(summary.length).toBeGreaterThan(100)
  })

  it('increments from a prior summary instead of discarding it', () => {
    const summary = buildExtractiveSummary(
      [
        {
          sender_type: 'customer',
          content_text: 'What is the warranty on hybrid SUV service?',
        },
      ],
      'Customer asked about hybrid SUV servicing.',
    )
    expect(summary).toMatch(/hybrid SUV/i)
    expect(summary).toMatch(/warranty/i)
  })
})

describe('prependSummaryToMessages', () => {
  it('leaves messages unchanged when summary is empty', () => {
    const msgs = [{ role: 'user' as const, content: 'hi' }]
    expect(prependSummaryToMessages(msgs, null)).toEqual(msgs)
  })

  it('prepends a labeled summary note', () => {
    const out = prependSummaryToMessages(
      [{ role: 'user', content: 'How much?' }],
      'Customer asked about dental implants.',
    )
    expect(out).toHaveLength(2)
    expect(out[0].role).toBe('assistant')
    expect(out[0].content).toMatch(/Earlier conversation summary/)
    expect(out[0].content).toMatch(/dental implants/)
    expect(out[1].content).toBe('How much?')
  })
})
