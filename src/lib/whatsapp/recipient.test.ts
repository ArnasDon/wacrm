import { describe, expect, it } from 'vitest'

import { isWhatsAppUserId, recipientFields, sendTarget } from './recipient'

describe('sendTarget', () => {
  it.each([
    ['the number, digits only', { phone: '+51 987 654 321', wa_user_id: 'PE.1349', wa_phone: '51987654321' }, '51987654321'],
    ['the number when there is no id', { phone: '+51 987 654 321' }, '51987654321'],
    ['the id when the team noted down the number', { phone: '+51 987 654 321', wa_user_id: 'PE.1349' }, 'PE.1349'],
    ['the id when the team changed the number', { phone: '51911112222', wa_user_id: 'PE.1349', wa_phone: '51987654321' }, 'PE.1349'],
    ['the id when there is no number', { phone: '', wa_user_id: 'PE.1349' }, 'PE.1349'],
    ['the id when the number is not one', { phone: '123', wa_user_id: 'PE.ENT.1181' }, 'PE.ENT.1181'],
    ['nobody without either', { phone: '', wa_user_id: null }, null],
    ['nobody for an id of another shape', { phone: '', wa_user_id: '1349' }, null],
    ['nobody without a contact', null, null],
  ])('%s', (_label, contact, expected) => {
    expect(sendTarget(contact)).toBe(expected)
  })
})

it('a number is never taken for an id', () => {
  for (const phone of ['51987654321', '+51987654321', '51 987.654', '', 'PE.', 'PER.1']) {
    expect(isWhatsAppUserId(phone)).toBe(false)
  }
})

it('a message names its recipient in one field only', () => {
  expect(recipientFields('51987654321')).toEqual({ recipient_type: 'individual', to: '51987654321' })
  expect(recipientFields('PE.1349')).toEqual({ recipient_type: 'individual', recipient: 'PE.1349' })
})
