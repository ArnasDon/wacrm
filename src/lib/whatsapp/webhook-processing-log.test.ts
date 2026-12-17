import { describe, expect, it } from 'vitest'

import { describeError, maskPhones } from './webhook-processing-log'

describe('describeError', () => {
  it('keeps the code and message of a database error and drops the row', () => {
    const error = {
      code: '23514',
      message: 'new row for relation "messages" violates check constraint "messages_status_check"',
      details: 'Failing row contains (1, texto privado, 51987654321).',
      hint: 'texto privado',
    }

    expect(describeError(error)).toEqual({ code: error.code, message: error.message })
  })

  it('drops the message when it quotes the rejected value', () => {
    expect(
      describeError({
        code: '22P02',
        message: 'invalid input syntax for type integer: "texto privado"',
      }),
    ).toEqual({ code: '22P02' })
  })

  it('says where an exception came from', () => {
    const described = describeError(new TypeError('Cannot send to +51 987 654 321'))

    expect(described).toMatchObject({ name: 'TypeError', message: 'Cannot send to ***21' })
    expect(described.at).toContain('webhook-processing-log.test')
  })

  it('accepts anything thrown', () => {
    expect(describeError('51987654321 falló')).toEqual({ message: '***21 falló' })
    expect(describeError(undefined)).toEqual({ message: 'undefined' })
  })
})

it('maskPhones leaves error codes and identifiers readable', () => {
  expect(maskPhones('(#131030) 51987654321 not in list')).toBe('(#131030) ***21 not in list')
  const id = 'f2b7a1de-1111-4222-8333-123456789012'
  expect(maskPhones(`row ${id}`)).toBe(`row ${id}`)
})
