import { isNumericMetaId } from './waba-pairing'

export type AppCredentialField = 'app_id' | 'app_secret'

export type AppCredentialsInput =
  | { ok: true; appId: string | null | undefined; appSecret: string | null | undefined }
  | { ok: false; field: AppCredentialField }

const APP_ID_MAX_LENGTH = 32
const APP_SECRET_PATTERN = /^[A-Za-z0-9]{16,128}$/

function parseAppId(raw: unknown): { ok: true; value: string | null | undefined } | { ok: false } {
  if (raw === undefined) return { ok: true, value: undefined }
  if (raw === null) return { ok: true, value: null }
  if (typeof raw !== 'string') return { ok: false }
  const value = raw.trim()
  if (value === '') return { ok: true, value: null }
  if (!isNumericMetaId(value) || value.length > APP_ID_MAX_LENGTH) return { ok: false }
  return { ok: true, value }
}

function parseAppSecret(raw: unknown): { ok: true; value: string | null | undefined } | { ok: false } {
  if (raw === undefined) return { ok: true, value: undefined }
  if (raw === null) return { ok: true, value: null }
  if (typeof raw !== 'string') return { ok: false }
  const value = raw.trim()
  if (value === '') return { ok: true, value: undefined }
  if (!APP_SECRET_PATTERN.test(value)) return { ok: false }
  return { ok: true, value }
}

export function parseAppCredentialsInput(body: {
  app_id?: unknown
  app_secret?: unknown
}): AppCredentialsInput {
  const appId = parseAppId(body.app_id)
  if (!appId.ok) return { ok: false, field: 'app_id' }
  const appSecret = parseAppSecret(body.app_secret)
  if (!appSecret.ok) return { ok: false, field: 'app_secret' }
  return { ok: true, appId: appId.value, appSecret: appSecret.value }
}

export function effectiveAppId(
  input: string | null | undefined,
  stored: string | null | undefined,
): string | null {
  return input !== undefined ? input : stored ?? null
}

export function effectiveAppSecret(
  input: string | null | undefined,
  readStored: () => string | null,
): string | null {
  if (input !== undefined) return input
  return readStored()
}

export function appCredentialsPatch(
  appId: string | null | undefined,
  encryptedAppSecret: string | null | undefined,
): { app_id?: string | null; app_secret?: string | null } {
  return {
    ...(appId !== undefined ? { app_id: appId } : {}),
    ...(encryptedAppSecret !== undefined ? { app_secret: encryptedAppSecret } : {}),
  }
}
