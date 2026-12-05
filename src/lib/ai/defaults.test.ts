import { describe, it, expect, afterEach, vi } from 'vitest'
import { aiAutoReplyDebounceMs, MAX_AUTOREPLY_DEBOUNCE_MS } from './defaults'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('aiAutoReplyDebounceMs', () => {
  it('defaults to 4000 ms when unset, blank, invalid or negative', () => {
    vi.stubEnv('AI_AUTOREPLY_DEBOUNCE_MS', undefined)
    expect(aiAutoReplyDebounceMs()).toBe(4000)
    for (const v of ['', '  ', 'abc', '-1']) {
      vi.stubEnv('AI_AUTOREPLY_DEBOUNCE_MS', v)
      expect(aiAutoReplyDebounceMs()).toBe(4000)
    }
  })

  it('honours 0 as "disabled"', () => {
    vi.stubEnv('AI_AUTOREPLY_DEBOUNCE_MS', '0')
    expect(aiAutoReplyDebounceMs()).toBe(0)
  })

  it('floors in-range values and clamps above the max', () => {
    vi.stubEnv('AI_AUTOREPLY_DEBOUNCE_MS', '2500.7')
    expect(aiAutoReplyDebounceMs()).toBe(2500)
    vi.stubEnv('AI_AUTOREPLY_DEBOUNCE_MS', '60000')
    expect(aiAutoReplyDebounceMs()).toBe(MAX_AUTOREPLY_DEBOUNCE_MS)
  })
})
