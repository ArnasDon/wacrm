export const REQUIRED_TOKEN_SCOPES = [
  'whatsapp_business_messaging',
  'whatsapp_business_management',
] as const

export const SETUP_CHECK_IDS = [
  'token',
  'app_credentials',
  'scopes',
  'expiry',
  'phone_in_waba',
  'app_subscribed',
] as const

export type SetupCheckId = (typeof SETUP_CHECK_IDS)[number]

export const SETUP_CHECK_STATUSES = ['pass', 'warn', 'fail', 'skipped'] as const

export type SetupCheckStatus = (typeof SETUP_CHECK_STATUSES)[number]

export const SETUP_CHECK_CODES = [
  'token_valid',
  'token_invalid',
  'token_app_mismatch',
  'app_credentials_ok',
  'app_credentials_rejected',
  'app_credentials_not_provided',
  'app_id_missing',
  'app_credentials_check_failed',
  'scopes_ok',
  'scopes_missing',
  'scopes_unchecked',
  'never_expires',
  'expires_at',
  'expiry_unchecked',
  'phone_in_waba',
  'no_waba_id',
  'subscribed',
  'not_subscribed',
  'other_app_subscribed',
  'subscription_check_failed',
] as const

export type SetupCheckCode = (typeof SETUP_CHECK_CODES)[number]

export type SetupCheck = {
  id: SetupCheckId
  status: SetupCheckStatus
  code: SetupCheckCode
  params?: Record<string, string>
  detail?: string
}

export function setupBlocksSave(checks: readonly SetupCheck[]): boolean {
  return checks.some((check) => check.status === 'fail')
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && values.some((candidate) => candidate === value)
}

function parseParams(raw: unknown): Record<string, string> | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const params: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') params[key] = value
  }
  return params
}

function parseSetupCheck(raw: unknown): SetupCheck | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = new Map<string, unknown>(Object.entries(raw))
  const id = record.get('id')
  const status = record.get('status')
  const code = record.get('code')
  if (!isOneOf(SETUP_CHECK_IDS, id) || !isOneOf(SETUP_CHECK_STATUSES, status) || !isOneOf(SETUP_CHECK_CODES, code)) {
    return null
  }
  const detail = record.get('detail')
  return {
    id,
    status,
    code,
    params: parseParams(record.get('params')),
    ...(typeof detail === 'string' && detail ? { detail } : {}),
  }
}

export function parseSetupChecks(raw: unknown): SetupCheck[] {
  if (!Array.isArray(raw)) return []
  return raw.map(parseSetupCheck).filter((check): check is SetupCheck => check !== null)
}

export function setupCheckDisplayParams(
  check: SetupCheck,
  formatDate: (iso: string) => string,
): Record<string, string> {
  const params = { ...check.params }
  if (check.code === 'expires_at' && params.date) params.date = formatDate(params.date)
  return params
}

export function canOfferSubscribe(checks: readonly SetupCheck[]): boolean {
  return checks.some((check) => check.id === 'app_subscribed' && check.code === 'not_subscribed')
}

export function replaceSetupCheck(checks: readonly SetupCheck[], next: SetupCheck): SetupCheck[] {
  return checks.map((check) => (check.id === next.id ? next : check))
}
