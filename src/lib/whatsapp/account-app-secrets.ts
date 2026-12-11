import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from './encryption'
import { isNumericMetaId } from './waba-pairing'
import type {
  AccountAppSecret,
  WebhookAccountSecret,
  WebhookCandidateIds,
  WebhookSecretResolver,
} from './webhook-signature'

export const WEBHOOK_LOOKUP_CHUNK_SIZE = 100

const SECRET_COLUMNS = 'account_id, phone_number_id, waba_id, app_secret'

export class AppSecretLookupError extends Error {
  constructor(column: string, reason: string) {
    super(`whatsapp_config lookup by ${column} failed: ${reason}`)
    this.name = 'AppSecretLookupError'
  }
}

function candidateIds(ids: readonly string[]): string[] {
  return [...new Set(ids.filter(isNumericMetaId))]
}

function chunks(ids: readonly string[]): string[][] {
  const out: string[][] = []
  for (let start = 0; start < ids.length; start += WEBHOOK_LOOKUP_CHUNK_SIZE) {
    out.push(ids.slice(start, start + WEBHOOK_LOOKUP_CHUNK_SIZE))
  }
  return out
}

export function toAccountAppSecret(
  stored: unknown,
  decryptSecret: (value: string) => string = decrypt,
): AccountAppSecret {
  if (typeof stored !== 'string' || stored === '') return { kind: 'fallback' }
  try {
    return { kind: 'own', secret: decryptSecret(stored) }
  } catch {
    return { kind: 'unusable' }
  }
}

function toWebhookAccountSecret(raw: unknown): WebhookAccountSecret | null {
  if (typeof raw !== 'object' || raw === null) return null
  const row = new Map<string, unknown>(Object.entries(raw))
  const accountId = row.get('account_id')
  if (typeof accountId !== 'string') return null
  const phoneNumberId = row.get('phone_number_id')
  const wabaId = row.get('waba_id')
  return {
    accountId,
    phoneNumberId: typeof phoneNumberId === 'string' ? phoneNumberId : null,
    wabaId: typeof wabaId === 'string' ? wabaId : null,
    appSecret: toAccountAppSecret(row.get('app_secret')),
  }
}

async function selectByColumn(
  db: SupabaseClient,
  column: 'phone_number_id' | 'waba_id',
  ids: readonly string[],
): Promise<WebhookAccountSecret[]> {
  const accounts: WebhookAccountSecret[] = []
  for (const chunk of chunks(ids)) {
    const { data, error } = await db.from('whatsapp_config').select(SECRET_COLUMNS).in(column, chunk)
    if (error) throw new AppSecretLookupError(column, error.code || 'no error code')
    const rows: unknown[] = data ?? []
    for (const row of rows) {
      const account = toWebhookAccountSecret(row)
      if (account) accounts.push(account)
    }
  }
  return accounts
}

export function createAccountAppSecretResolver(db: SupabaseClient): WebhookSecretResolver {
  return async (ids: WebhookCandidateIds) => {
    const [byPhone, byWaba] = await Promise.all([
      selectByColumn(db, 'phone_number_id', candidateIds(ids.phoneNumberIds)),
      selectByColumn(db, 'waba_id', candidateIds(ids.wabaIds)),
    ])
    const seen = new Set<string>()
    const accounts: WebhookAccountSecret[] = []
    for (const account of [...byPhone, ...byWaba]) {
      const key = `${account.accountId}:${account.phoneNumberId ?? ''}`
      if (seen.has(key)) continue
      seen.add(key)
      accounts.push(account)
    }
    return accounts
  }
}
