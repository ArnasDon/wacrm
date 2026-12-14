import { describe, expect, it } from 'vitest'
import { assertSafeCrmUrl } from './outbox'

describe('assertSafeCrmUrl', () => {
  it('allows https destinations', () => {
    expect(assertSafeCrmUrl('https://crm.example.com/leads').hostname).toBe(
      'crm.example.com',
    )
  })

  it('allows local mock http', () => {
    expect(assertSafeCrmUrl('http://127.0.0.1:9999/mock').hostname).toBe(
      '127.0.0.1',
    )
  })

  it('blocks non-https remote http', () => {
    expect(() => assertSafeCrmUrl('http://evil.example/x')).toThrow(/https/i)
  })

  it('blocks embedded credentials', () => {
    expect(() =>
      assertSafeCrmUrl('https://user:pass@crm.example.com/x'),
    ).toThrow(/credentials/i)
  })
})
