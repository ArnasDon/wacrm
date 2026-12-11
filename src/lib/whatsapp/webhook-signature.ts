import crypto from 'node:crypto'

/**
 * Verify the HMAC-SHA256 signature Meta attaches to webhook POSTs.
 *
 * Meta signs the raw request body with your App Secret and sends the
 * result in the `x-hub-signature-256: sha256=<hex>` header. Without
 * verification, anyone who knows our webhook URL can POST fabricated
 * status updates and drift broadcast counts arbitrarily.
 *
 * Reference:
 *   https://developers.facebook.com/docs/graph-api/webhooks/getting-started#verify-payloads
 *
 * Contract:
 *   `META_APP_SECRET` is **required**. If it's missing we fail closed —
 *   every request is rejected until the operator configures the
 *   secret. A previous version fell open with a warning log, which is
 *   unsafe for a public template: anyone who forgets the env var would
 *   be running a fully spoofable webhook.
 *
 *   It may hold **several** secrets separated by commas (issue #500).
 *   Each Meta App signs with its own secret, so one deployment that
 *   receives webhooks from WABAs living under different Meta Apps needs
 *   to accept any of them. A request is valid when its signature
 *   matches ANY configured secret; each candidate is compared in
 *   constant time. See docs/multi-waba.md.
 */

/**
 * Split `META_APP_SECRET` into its candidate secrets: comma-separated,
 * whitespace trimmed, empties dropped. Exported for tests and for
 * anything else that wants to know how many apps are configured.
 */
export function parseAppSecrets(raw: string | undefined): string[] {
  if (!raw) return []
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

function signatureMatches(rawBody: string, signatureHeader: string, secret: string): boolean {
  const expected =
    'sha256=' +
    crypto.createHmac('sha256', secret).update(rawBody).digest('hex')

  const a = Buffer.from(signatureHeader)
  const b = Buffer.from(expected)
  // Bail if lengths differ — timingSafeEqual throws otherwise.
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

export function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
): boolean {
  const secrets = parseAppSecrets(process.env.META_APP_SECRET)
  if (secrets.length === 0) {
    console.error(
      '[webhook] META_APP_SECRET is not set — rejecting request. ' +
        'Configure the env var (Meta → App Settings → Basic → App Secret) ' +
        'to enable signature verification.',
    )
    return false
  }

  if (!signatureHeader) return false
  if (!signatureHeader.startsWith('sha256=')) return false

  // Deliberately no early return inside the loop's compare: every
  // candidate is checked with timingSafeEqual, and the loop cost is
  // proportional to the number of configured apps (public knowledge
  // from the operator's point of view), not to the secret contents.
  let ok = false
  for (const secret of secrets) {
    if (signatureMatches(rawBody, signatureHeader, secret)) ok = true
  }
  return ok
}

export function verifyTokenMatches(stored: string, presented: string): boolean {
  const a = crypto.createHash('sha256').update(stored).digest()
  const b = crypto.createHash('sha256').update(presented).digest()
  return crypto.timingSafeEqual(a, b)
}

export type AccountAppSecret =
  | { kind: 'own'; secret: string }
  | { kind: 'fallback' }
  | { kind: 'unusable' }

export type WebhookAccountSecret = {
  accountId: string
  phoneNumberId: string | null
  wabaId: string | null
  appSecret: AccountAppSecret
}

export type WebhookCandidateIds = {
  phoneNumberIds: string[]
  wabaIds: string[]
}

export type WebhookSecretResolver = (ids: WebhookCandidateIds) => Promise<WebhookAccountSecret[]>

export type VerifyAccountWebhookArgs = {
  rawBody: string
  signatureHeader: string | null
  resolveSecrets: WebhookSecretResolver
  fallbackSecrets: readonly string[]
}

export type VerifiedWebhookEntry = Record<string, unknown>

export type AccountWebhookVerification =
  | {
      ok: true
      payload: Record<string, unknown> & { entry: VerifiedWebhookEntry[] }
      accountIds: string[]
      droppedEntries: number
    }
  | { ok: false; reason: 'missing_signature' | 'malformed_body' | 'signature_mismatch' }

const SIGNATURE_PREFIX = 'sha256='

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function entryPhoneNumberIds(entry: Record<string, unknown>): string[] {
  const changes = Array.isArray(entry.changes) ? entry.changes : []
  const ids = new Set<string>()
  for (const change of changes) {
    if (!isRecord(change) || !isRecord(change.value) || !isRecord(change.value.metadata)) continue
    const id = nonEmptyString(change.value.metadata.phone_number_id)
    if (id) ids.add(id)
  }
  return [...ids]
}

type ParsedEntry = {
  entry: VerifiedWebhookEntry
  phoneNumberIds: string[]
  wabaId: string | null
}

function parseWebhookEntries(rawBody: string): { payload: Record<string, unknown>; entries: ParsedEntry[] } | null {
  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return null
  }
  if (!isRecord(payload) || !Array.isArray(payload.entry)) return null
  const entries: ParsedEntry[] = []
  for (const entry of payload.entry) {
    if (!isRecord(entry)) return null
    entries.push({ entry, phoneNumberIds: entryPhoneNumberIds(entry), wabaId: nonEmptyString(entry.id) })
  }
  return { payload, entries }
}

function collectWebhookCandidateIds(entries: readonly ParsedEntry[]): WebhookCandidateIds {
  const phoneNumberIds = new Set<string>()
  const wabaIds = new Set<string>()
  for (const entry of entries) {
    for (const id of entry.phoneNumberIds) phoneNumberIds.add(id)
    if (entry.wabaId) wabaIds.add(entry.wabaId)
  }
  return { phoneNumberIds: [...phoneNumberIds], wabaIds: [...wabaIds] }
}

function accountsForEntry(
  entry: ParsedEntry,
  accounts: readonly WebhookAccountSecret[],
): WebhookAccountSecret[] {
  const byPhone = accounts.filter(
    (account) => account.phoneNumberId !== null && entry.phoneNumberIds.includes(account.phoneNumberId),
  )
  if (byPhone.length > 0) return byPhone
  if (!entry.wabaId) return []
  return accounts.filter((account) => account.wabaId === entry.wabaId)
}

function matchingSecrets(
  rawBody: string,
  signatureHeader: string,
  candidates: ReadonlySet<string>,
): Set<string> {
  const matched = new Set<string>()
  for (const secret of candidates) {
    if (signatureMatches(rawBody, signatureHeader, secret)) matched.add(secret)
  }
  return matched
}

function accountAcceptsSignature(
  account: WebhookAccountSecret,
  matched: ReadonlySet<string>,
  fallbackSecrets: readonly string[],
): boolean {
  if (account.appSecret.kind === 'own') return matched.has(account.appSecret.secret)
  if (account.appSecret.kind === 'unusable') return false
  return fallbackSecrets.some((secret) => matched.has(secret))
}

function entryAcceptsSignature(
  owners: readonly WebhookAccountSecret[],
  matched: ReadonlySet<string>,
  fallbackSecrets: readonly string[],
): boolean {
  if (owners.length === 0) return fallbackSecrets.some((secret) => matched.has(secret))
  return owners.every((owner) => accountAcceptsSignature(owner, matched, fallbackSecrets))
}

export async function verifyAccountWebhookSignature(
  args: VerifyAccountWebhookArgs,
): Promise<AccountWebhookVerification> {
  const { rawBody, signatureHeader, resolveSecrets, fallbackSecrets } = args
  if (!signatureHeader || !signatureHeader.startsWith(SIGNATURE_PREFIX)) {
    return { ok: false, reason: 'missing_signature' }
  }

  const parsed = parseWebhookEntries(rawBody)
  if (!parsed) return { ok: false, reason: 'malformed_body' }

  const accounts = await resolveSecrets(collectWebhookCandidateIds(parsed.entries))
  const candidates = new Set<string>(fallbackSecrets)
  for (const account of accounts) {
    if (account.appSecret.kind === 'own') candidates.add(account.appSecret.secret)
  }
  const matched = matchingSecrets(rawBody, signatureHeader, candidates)
  if (matched.size === 0) return { ok: false, reason: 'signature_mismatch' }

  const accepted: VerifiedWebhookEntry[] = []
  const accountIds = new Set<string>()
  for (const entry of parsed.entries) {
    const owners = accountsForEntry(entry, accounts)
    if (!entryAcceptsSignature(owners, matched, fallbackSecrets)) continue
    accepted.push(entry.entry)
    for (const owner of owners) accountIds.add(owner.accountId)
  }

  if (accepted.length === 0 && parsed.entries.length > 0) {
    return { ok: false, reason: 'signature_mismatch' }
  }

  return {
    ok: true,
    payload: { ...parsed.payload, entry: accepted },
    accountIds: [...accountIds],
    droppedEntries: parsed.entries.length - accepted.length,
  }
}
