import { beforeEach, describe, expect, it, vi } from 'vitest'

const meta = vi.hoisted(() => ({
  debugAccessToken: vi.fn(),
  getSubscribedApps: vi.fn(),
}))

vi.mock('./meta-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./meta-api')>()
  return { ...actual, ...meta }
})

import { MetaApiError } from './meta-api'
import {
  checksFromTokenDebug,
  missingTokenScopes,
  phoneInWabaCheck,
  runSubscriptionCheck,
  runTokenChecks,
  subscriptionCheck,
} from './setup-checks'
import { setupBlocksSave } from './setup-check-types'

const BOTH_SCOPES = ['whatsapp_business_messaging', 'whatsapp_business_management']

function byId(checks: { id: string }[], id: string) {
  return checks.find((check) => check.id === id)
}

beforeEach(() => {
  meta.debugAccessToken.mockReset()
  meta.getSubscribedApps.mockReset()
})

describe('missingTokenScopes', () => {
  it('lists the WhatsApp permissions the token lacks', () => {
    expect(missingTokenScopes(BOTH_SCOPES)).toEqual([])
    expect(missingTokenScopes(['whatsapp_business_messaging', 'business_management'])).toEqual([
      'whatsapp_business_management',
    ])
  })
})

describe('checksFromTokenDebug', () => {
  it('passes a permanent token with both permissions from the same app', () => {
    const checks = checksFromTokenDebug(
      { isValid: true, appId: '42', expiresAtSeconds: 0, scopes: BOTH_SCOPES },
      '42',
    )
    expect(checks.map((check) => [check.id, check.status, check.code])).toEqual([
      ['token', 'pass', 'token_valid'],
      ['app_credentials', 'pass', 'app_credentials_ok'],
      ['scopes', 'pass', 'scopes_ok'],
      ['expiry', 'pass', 'never_expires'],
    ])
    expect(setupBlocksSave(checks)).toBe(false)
  })

  it('blocks the save when Meta reports the token invalid', () => {
    const checks = checksFromTokenDebug({ isValid: false, appId: null, expiresAtSeconds: null, scopes: [] }, '42')
    expect(byId(checks, 'token')).toMatchObject({ status: 'fail', code: 'token_invalid' })
    expect(setupBlocksSave(checks)).toBe(true)
  })

  it('warns about missing scopes, an expiry date and a token from another app without blocking', () => {
    const checks = checksFromTokenDebug(
      { isValid: true, appId: '7', expiresAtSeconds: 1_800_000_000, scopes: ['whatsapp_business_messaging'] },
      '42',
    )
    expect(byId(checks, 'token')).toEqual({
      id: 'token',
      status: 'warn',
      code: 'token_app_mismatch',
      params: { tokenAppId: '7', appId: '42' },
    })
    expect(byId(checks, 'scopes')).toMatchObject({
      status: 'warn',
      params: { scopes: 'whatsapp_business_management' },
    })
    expect(byId(checks, 'expiry')).toMatchObject({
      status: 'warn',
      code: 'expires_at',
      params: { date: '2027-01-15T08:00:00.000Z' },
    })
    expect(setupBlocksSave(checks)).toBe(false)
  })
})

describe('runTokenChecks', () => {
  it('skips the permission check without an App Secret and never calls Meta', async () => {
    const checks = await runTokenChecks({ accessToken: 't', appId: '42', appSecret: null })
    expect(meta.debugAccessToken).not.toHaveBeenCalled()
    expect(byId(checks, 'app_credentials')).toMatchObject({ status: 'skipped', code: 'app_credentials_not_provided' })
    expect(byId(checks, 'scopes')).toMatchObject({ status: 'skipped' })
    expect(setupBlocksSave(checks)).toBe(false)
  })

  it('asks for the App ID when only the secret is known', async () => {
    const checks = await runTokenChecks({ accessToken: 't', appId: null, appSecret: 'secret' })
    expect(meta.debugAccessToken).not.toHaveBeenCalled()
    expect(byId(checks, 'app_credentials')).toMatchObject({ status: 'warn', code: 'app_id_missing' })
  })

  it('debugs the token with the app token and a timeout signal', async () => {
    meta.debugAccessToken.mockResolvedValueOnce({ isValid: true, appId: '42', expiresAtSeconds: 0, scopes: BOTH_SCOPES })

    const checks = await runTokenChecks({ accessToken: 'user-token', appId: '42', appSecret: 'secret' })

    expect(meta.debugAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ inputToken: 'user-token', appId: '42', appSecret: 'secret', signal: expect.any(AbortSignal) }),
    )
    expect(setupBlocksSave(checks)).toBe(false)
  })

  it.each([101, 190])('blocks the save when Meta rejects the App ID or App Secret (code %i)', async (code) => {
    meta.debugAccessToken.mockRejectedValueOnce(new MetaApiError('bad app', { code, httpStatus: 400 }))

    const checks = await runTokenChecks({ accessToken: 't', appId: '42', appSecret: 'wrong' })

    expect(byId(checks, 'app_credentials')).toMatchObject({ status: 'fail', code: 'app_credentials_rejected' })
    expect(setupBlocksSave(checks)).toBe(true)
  })

  it('only warns, with a plain explanation, when Meta cannot be reached', async () => {
    meta.debugAccessToken.mockRejectedValueOnce(new Error('network down'))

    const checks = await runTokenChecks({ accessToken: 't', appId: '42', appSecret: 'secret' })
    const appCheck = byId(checks, 'app_credentials')

    expect(appCheck).toMatchObject({ status: 'warn', code: 'app_credentials_check_failed' })
    expect(appCheck && 'detail' in appCheck && appCheck.detail).toContain('Could not reach the Meta Graph API')
    expect(setupBlocksSave(checks)).toBe(false)
  })
})

describe('subscription checks', () => {
  it('passes when the configured app is subscribed', () => {
    expect(subscriptionCheck([{ whatsapp_business_api_data: { id: '42' } }], '42')).toMatchObject({
      status: 'pass',
      code: 'subscribed',
    })
  })

  it('warns when nothing or another app is subscribed', () => {
    expect(subscriptionCheck([], '42')).toMatchObject({ status: 'warn', code: 'not_subscribed' })
    expect(subscriptionCheck([{ whatsapp_business_api_data: { id: '7' } }], '42')).toMatchObject({
      status: 'warn',
      code: 'other_app_subscribed',
      params: { appId: '42' },
    })
  })

  it('trusts any subscription when no app id is known', () => {
    expect(subscriptionCheck([{ whatsapp_business_api_data: { id: '7' } }], null).status).toBe('pass')
  })

  it('reads the subscription with a timeout and explains a failure', async () => {
    meta.getSubscribedApps.mockRejectedValueOnce(new MetaApiError('denied', { code: 200, httpStatus: 403 }))

    const check = await runSubscriptionCheck({ wabaId: '900', accessToken: 't', appId: '42' })

    expect(meta.getSubscribedApps).toHaveBeenCalledWith(expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(check).toMatchObject({ status: 'warn', code: 'subscription_check_failed' })
    expect(check.detail).toContain('whatsapp_business_management')
  })

  it('skips the subscription read without a WABA id', async () => {
    expect(await runSubscriptionCheck({ wabaId: null, accessToken: 't', appId: null })).toMatchObject({
      status: 'skipped',
    })
    expect(meta.getSubscribedApps).not.toHaveBeenCalled()
    expect(phoneInWabaCheck(null)).toMatchObject({ status: 'warn', code: 'no_waba_id' })
    expect(phoneInWabaCheck('900')).toMatchObject({ status: 'pass' })
  })
})
