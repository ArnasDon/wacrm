import { describe, expect, it } from 'vitest'
import { fitMessagesToTokenBudget } from './input-budget'
import { estimateMessagesTokens, estimateTokenCount } from './token-estimate'

describe('fitMessagesToTokenBudget', () => {
  it('leaves short transcripts unchanged', () => {
    const msgs = [
      { role: 'user' as const, content: 'Do you offer dental implants?' },
      { role: 'assistant' as const, content: 'Yes, we do.' },
      { role: 'user' as const, content: 'How much does it cost?' },
    ]
    expect(fitMessagesToTokenBudget(msgs, 2000)).toEqual(msgs)
  })

  it('drops older turns before truncating the latest user message', () => {
    const old = { role: 'user' as const, content: 'A'.repeat(4000) }
    const mid = { role: 'assistant' as const, content: 'B'.repeat(4000) }
    const latest = {
      role: 'user' as const,
      content: 'How much does the dental implant package cost?',
    }
    const out = fitMessagesToTokenBudget([old, mid, latest], 400)
    expect(out[out.length - 1].content).toContain('dental implant')
    expect(estimateMessagesTokens(out)).toBeLessThanOrEqual(450)
    // Oldest giant turn should be gone or heavily reduced.
    expect(out.some((m) => m.content === old.content)).toBe(false)
  })

  it('truncates an oversized latest message while keeping its ending', () => {
    const tail = 'What is the warranty on hybrid SUV service?'
    const latest = {
      role: 'user' as const,
      content: `${'X'.repeat(8000)}\n\n${tail}`,
    }
    const out = fitMessagesToTokenBudget([latest], 200)
    expect(out).toHaveLength(1)
    expect(out[0].content.endsWith(tail) || out[0].content.includes(tail)).toBe(
      true,
    )
    expect(estimateTokenCount(out[0].content)).toBeLessThanOrEqual(220)
  })
})
