import { describe, expect, it } from 'vitest'
import { isUuid } from './uuid'

describe('isUuid', () => {
  it('acepta un uuid en mayúsculas o minúsculas', () => {
    expect(isUuid(crypto.randomUUID())).toBe(true)
    expect(isUuid(crypto.randomUUID().toUpperCase())).toBe(true)
  })

  it.each([undefined, null, 42, '', 'no-es-un-id', `${crypto.randomUUID()}x`, ` ${crypto.randomUUID()}`])(
    'rechaza %s',
    (value) => expect(isUuid(value)).toBe(false),
  )
})
