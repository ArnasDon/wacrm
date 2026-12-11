import { describe, expect, it } from 'vitest'
import {
  canOfferSubscribe,
  parseSetupChecks,
  replaceSetupCheck,
  setupCheckDisplayParams,
  type SetupCheck,
} from './setup-check-types'

describe('parseSetupChecks', () => {
  it('keeps well-formed checks and drops anything the UI cannot label', () => {
    expect(
      parseSetupChecks([
        { id: 'scopes', status: 'warn', code: 'scopes_missing', params: { scopes: 'a', n: 2 }, detail: 'why' },
        { id: 'unknown', status: 'pass', code: 'token_valid' },
        { id: 'token', status: 'maybe', code: 'token_valid' },
        { id: 'token', status: 'pass', code: 'made_up' },
        null,
        'token',
      ]),
    ).toEqual([{ id: 'scopes', status: 'warn', code: 'scopes_missing', params: { scopes: 'a' }, detail: 'why' }])
  })

  it('returns an empty list for a missing or malformed payload', () => {
    expect(parseSetupChecks(undefined)).toEqual([])
    expect(parseSetupChecks({ id: 'token' })).toEqual([])
  })
})

describe('checklist helpers', () => {
  const notSubscribed: SetupCheck = { id: 'app_subscribed', status: 'warn', code: 'not_subscribed' }
  const tokenOk: SetupCheck = { id: 'token', status: 'pass', code: 'token_valid' }

  it('offers a subscribe button only when no app is subscribed', () => {
    expect(canOfferSubscribe([tokenOk, notSubscribed])).toBe(true)
    expect(canOfferSubscribe([tokenOk, { ...notSubscribed, code: 'other_app_subscribed' }])).toBe(false)
  })

  it('replaces a check in place after a retry', () => {
    const subscribed: SetupCheck = { id: 'app_subscribed', status: 'pass', code: 'subscribed' }
    expect(replaceSetupCheck([tokenOk, notSubscribed], subscribed)).toEqual([tokenOk, subscribed])
  })

  it('formats the expiry date for display only', () => {
    const expiry: SetupCheck = { id: 'expiry', status: 'warn', code: 'expires_at', params: { date: '2027-01-01T00:00:00.000Z' } }
    expect(setupCheckDisplayParams(expiry, () => 'Jan 1')).toEqual({ date: 'Jan 1' })
    expect(expiry.params).toEqual({ date: '2027-01-01T00:00:00.000Z' })
  })
})
