import { expect, it } from 'vitest'

import { isMessageTemplate } from './template-row-guard'

const row = { id: 't1', user_id: 'u1', name: 'aviso', body_text: 'Hola' }

it('accepts a template whose author no longer exists (PRIV-002)', () => {
  expect(isMessageTemplate({ ...row, user_id: null })).toBe(true)
})

it('rejects a row without what the message needs', () => {
  expect(isMessageTemplate({ ...row, body_text: null })).toBe(false)
})
