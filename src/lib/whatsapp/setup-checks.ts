import {
  debugAccessToken,
  getSubscribedApps,
  MetaApiError,
  type AccessTokenDebugInfo,
  type SubscribedApp,
} from './meta-api'
import { explainMetaError } from './meta-error-explain'
import { appSubscriptionState } from './waba-pairing'
import { REQUIRED_TOKEN_SCOPES, type SetupCheck } from './setup-check-types'

export const META_SETUP_CHECK_TIMEOUT_MS = 10_000

const APP_CREDENTIAL_ERROR_CODES = new Set([101, 190])

export function metaSetupSignal(): AbortSignal {
  return AbortSignal.timeout(META_SETUP_CHECK_TIMEOUT_MS)
}

export function missingTokenScopes(scopes: readonly string[]): string[] {
  return REQUIRED_TOKEN_SCOPES.filter((scope) => !scopes.includes(scope))
}

function tokenCheck(info: AccessTokenDebugInfo, appId: string): SetupCheck {
  if (!info.isValid) return { id: 'token', status: 'fail', code: 'token_invalid' }
  if (info.appId && info.appId !== appId) {
    return {
      id: 'token',
      status: 'warn',
      code: 'token_app_mismatch',
      params: { tokenAppId: info.appId, appId },
    }
  }
  return { id: 'token', status: 'pass', code: 'token_valid' }
}

function scopesCheck(info: AccessTokenDebugInfo): SetupCheck {
  const missing = missingTokenScopes(info.scopes)
  if (missing.length === 0) return { id: 'scopes', status: 'pass', code: 'scopes_ok' }
  return { id: 'scopes', status: 'warn', code: 'scopes_missing', params: { scopes: missing.join(', ') } }
}

function expiryCheck(info: AccessTokenDebugInfo): SetupCheck {
  if (!info.expiresAtSeconds) return { id: 'expiry', status: 'pass', code: 'never_expires' }
  return {
    id: 'expiry',
    status: 'warn',
    code: 'expires_at',
    params: { date: new Date(info.expiresAtSeconds * 1000).toISOString() },
  }
}

export function checksFromTokenDebug(info: AccessTokenDebugInfo, appId: string): SetupCheck[] {
  return [
    tokenCheck(info, appId),
    { id: 'app_credentials', status: 'pass', code: 'app_credentials_ok' },
    scopesCheck(info),
    expiryCheck(info),
  ]
}

function uncheckedTokenChecks(appCredentials: SetupCheck): SetupCheck[] {
  return [
    { id: 'token', status: 'pass', code: 'token_valid' },
    appCredentials,
    { id: 'scopes', status: 'skipped', code: 'scopes_unchecked' },
    { id: 'expiry', status: 'skipped', code: 'expiry_unchecked' },
  ]
}

export function isAppCredentialRejection(err: unknown): boolean {
  return err instanceof MetaApiError && err.code !== null && APP_CREDENTIAL_ERROR_CODES.has(err.code)
}

export async function runTokenChecks(args: {
  accessToken: string
  appId: string | null
  appSecret: string | null
}): Promise<SetupCheck[]> {
  const { accessToken, appId, appSecret } = args
  if (!appSecret) {
    return uncheckedTokenChecks({
      id: 'app_credentials',
      status: 'skipped',
      code: 'app_credentials_not_provided',
    })
  }
  if (!appId) {
    return uncheckedTokenChecks({ id: 'app_credentials', status: 'warn', code: 'app_id_missing' })
  }
  try {
    const info = await debugAccessToken({
      inputToken: accessToken,
      appId,
      appSecret,
      signal: metaSetupSignal(),
    })
    return checksFromTokenDebug(info, appId)
  } catch (err) {
    if (isAppCredentialRejection(err)) {
      return uncheckedTokenChecks({
        id: 'app_credentials',
        status: 'fail',
        code: 'app_credentials_rejected',
      })
    }
    return uncheckedTokenChecks({
      id: 'app_credentials',
      status: 'warn',
      code: 'app_credentials_check_failed',
      detail: explainMetaError(err, 'debug_token').summary,
    })
  }
}

export function phoneInWabaCheck(wabaId: string | null): SetupCheck {
  if (!wabaId) return { id: 'phone_in_waba', status: 'warn', code: 'no_waba_id' }
  return { id: 'phone_in_waba', status: 'pass', code: 'phone_in_waba' }
}

export function subscriptionCheck(subs: readonly SubscribedApp[], appId: string | null): SetupCheck {
  const state = appSubscriptionState(subs, appId)
  if (!state.subscribed) return { id: 'app_subscribed', status: 'warn', code: 'not_subscribed' }
  if (state.appIdMatch === false) {
    return {
      id: 'app_subscribed',
      status: 'warn',
      code: 'other_app_subscribed',
      params: { appId: appId ?? '' },
    }
  }
  return { id: 'app_subscribed', status: 'pass', code: 'subscribed' }
}

export async function runSubscriptionCheck(args: {
  wabaId: string | null
  accessToken: string
  appId: string | null
}): Promise<SetupCheck> {
  const { wabaId, accessToken, appId } = args
  if (!wabaId) return { id: 'app_subscribed', status: 'skipped', code: 'no_waba_id' }
  try {
    const subs = await getSubscribedApps({ wabaId, accessToken, signal: metaSetupSignal() })
    return subscriptionCheck(subs, appId)
  } catch (err) {
    return {
      id: 'app_subscribed',
      status: 'warn',
      code: 'subscription_check_failed',
      detail: explainMetaError(err, 'subscribed_apps', { wabaId }).summary,
    }
  }
}
