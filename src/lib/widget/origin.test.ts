import { describe, expect, it } from 'vitest'
import { isOriginAllowed, normalizeOrigin } from './origin'

describe('normalizeOrigin', () => {
  it('keeps scheme + host', () => {
    expect(normalizeOrigin('https://Example.com/path?q=1')).toBe(
      'https://example.com',
    )
  })

  it('rejects non-http', () => {
    expect(normalizeOrigin('ftp://x.com')).toBeNull()
  })
})

describe('isOriginAllowed', () => {
  it('matches exact origins', () => {
    expect(
      isOriginAllowed('https://shop.example', ['https://shop.example']),
    ).toBe(true)
    expect(
      isOriginAllowed('https://evil.example', ['https://shop.example']),
    ).toBe(false)
  })

  it('optionally allows localhost', () => {
    expect(
      isOriginAllowed('http://localhost:3000', [], { allowLocalhost: true }),
    ).toBe(true)
    expect(isOriginAllowed('http://localhost:3000', [])).toBe(false)
  })
})
