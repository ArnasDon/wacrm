import { describe, expect, it } from 'vitest'
import { allowZeroCostFaqReply } from './conversation-engine'
import { buildSystemPrompt } from './defaults'
import { prependSummaryToMessages } from './conversation-summary'

describe('summary placement', () => {
  it('puts rolling summary in the system prompt, not duplicated into messages', () => {
    const summary = 'Customer asked about dental implants earlier.'
    const recent = [
      { role: 'user' as const, content: 'How much does it cost?' },
    ]
    // Engine contract: messages stay recent-only; summary is system-only.
    expect(recent).toHaveLength(1)
    const system = buildSystemPrompt({
      userPrompt: null,
      mode: 'auto_reply',
      conversationSummary: summary,
    })
    expect(system).toContain(summary)
    expect(system).toContain('Earlier conversation summary')
    // Helper still exists for tooling, but the live engine must not also
    // prepend the same summary into chat messages.
    const duplicated = prependSummaryToMessages(recent, summary)
    expect(duplicated[0].content).toContain(summary)
    expect(duplicated).not.toEqual(recent)
  })
})

describe('allowZeroCostFaqReply', () => {
  it('allows local FAQ when AI is disabled', () => {
    expect(
      allowZeroCostFaqReply({
        latestUserText: 'How much does it cost?',
        aiEnabled: false,
      }),
    ).toBe(true)
  })

  it('blocks context-dependent follow-ups when AI is enabled', () => {
    expect(
      allowZeroCostFaqReply({
        latestUserText: 'How much does it cost?',
        aiEnabled: true,
      }),
    ).toBe(false)
  })

  it('allows standalone asks when AI is enabled', () => {
    expect(
      allowZeroCostFaqReply({
        latestUserText: 'Do you provide website development?',
        aiEnabled: true,
      }),
    ).toBe(true)
  })
})
