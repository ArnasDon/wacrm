import { describe, expect, it } from 'vitest'

import { isMetaMediaHost, isMetaMediaId, parseMetaMediaUrl } from './meta-media-url'

describe('isMetaMediaId', () => {
  it.each(['1234567890', '0'])('accepts the numeric id %s', (id) => {
    expect(isMetaMediaId(id)).toBe(true)
  })

  it.each(['', 'abc', '123/../me', '12?fields=x', '1'.repeat(33), '12 3'])(
    'rejects %j',
    (id) => {
      expect(isMetaMediaId(id)).toBe(false)
    },
  )
})

describe('isMetaMediaHost', () => {
  it.each(['lookaside.fbsbx.com', 'scontent.xx.fbcdn.net', 'mmg.whatsapp.net', 'LOOKASIDE.FBSBX.COM'])(
    'accepts %s',
    (host) => {
      expect(isMetaMediaHost(host)).toBe(true)
    },
  )

  it.each(['fbsbx.com.evil.test', 'evilfbsbx.com', 'example.com', '169.254.169.254', 'localhost'])(
    'rejects %s',
    (host) => {
      expect(isMetaMediaHost(host)).toBe(false)
    },
  )
})

describe('parseMetaMediaUrl', () => {
  it('accepts an https Meta CDN url', () => {
    expect(parseMetaMediaUrl('https://lookaside.fbsbx.com/whatsapp/abc?mid=1').hostname).toBe(
      'lookaside.fbsbx.com',
    )
  })

  it('resolves a relative redirect against the current url', () => {
    expect(
      parseMetaMediaUrl('/other', 'https://lookaside.fbsbx.com/whatsapp/abc').toString(),
    ).toBe('https://lookaside.fbsbx.com/other')
  })

  it.each([
    'http://lookaside.fbsbx.com/whatsapp/abc',
    'https://attacker.test/collect',
    'https://user:pass@lookaside.fbsbx.com/x',
    'https://lookaside.fbsbx.com:8443/x',
    'not a url',
  ])('rejects %s', (raw) => {
    expect(() => parseMetaMediaUrl(raw)).toThrow()
  })
})
