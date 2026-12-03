// AG LABS: serializes refreshes per account and updates the credential
// only if it is still the one used to request the new token.
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { AiError, type ProviderResult } from '@/lib/ai/types'
import type { ProviderArgs } from '@/lib/ai/providers/shared'
import {
  credentialFromTokens,
  generateWithCredential,
  parseCredential,
  refreshTokens,
  serializeCredential,
  type ChatGptCredential,
} from './chatgpt'

const MARGIN_MS = 5 * 60_000
const LEASE_SECONDS = 60
const WAIT_MS = 15_000

const renewalUnavailable = () =>
  new AiError('Não consegui renovar o acesso ao ChatGPT agora. Tente de novo.', {
    code: 'timeout',
    status: 504,
  })

async function readStored(accountId: string): Promise<{ credential: ChatGptCredential; encrypted: string }> {
  const { data, error } = await supabaseAdmin()
    .from('ai_configs')
    .select('provider, api_key')
    .eq('account_id', accountId)
    .maybeSingle()
  if (error) throw renewalUnavailable()
  if (!data || data.provider !== 'chatgpt' || !data.api_key) {
    throw new AiError('A conexão com o ChatGPT mudou. Atualize a página e tente de novo.', {
      code: 'invalid_key',
      status: 401,
    })
  }
  try {
    return { credential: parseCredential(decrypt(data.api_key)), encrypted: data.api_key }
  } catch {
    throw new AiError('Não consegui ler a credencial. Conecte o ChatGPT de novo.', {
      code: 'invalid_key',
      status: 401,
    })
  }
}

export function sealCredential(credential: ChatGptCredential): string {
  return encrypt(serializeCredential(credential))
}

async function refreshAndSave(accountId: string): Promise<ChatGptCredential> {
  const { credential, encrypted } = await readStored(accountId)
  if (credential.expires - Date.now() > MARGIN_MS) return credential

  const next = credentialFromTokens(await refreshTokens(credential.refresh), accountId, credential)
  const { data: saved, error } = await supabaseAdmin().rpc('aglabs_save_chatgpt_refresh', {
    p_account_id: accountId,
    p_previous: encrypted,
    p_replacement: sealCredential(next),
  })
  if (error) throw renewalUnavailable()
  if (saved === true) return next

  // An admin reconnected while the provider was issuing the new token.
  const current = (await readStored(accountId)).credential
  if (current.expires > Date.now()) return current
  throw renewalUnavailable()
}

export async function freshCredential(credential: ChatGptCredential): Promise<ChatGptCredential> {
  if (credential.expires - Date.now() > MARGIN_MS) return credential
  const { data: leased, error } = await supabaseAdmin().rpc('aglabs_ai_oauth_lease', {
    p_account_id: credential.accountId,
    p_seconds: LEASE_SECONDS,
  })
  if (error) {
    // Single-use refresh tokens must never be spent without the lease.
    if (credential.expires > Date.now()) return credential
    throw renewalUnavailable()
  }
  // Let the lease expire. Deleting it by account could clear a newer lease
  // if this request outlives its own.
  if (leased === true) return refreshAndSave(credential.accountId)

  const deadline = Date.now() + WAIT_MS
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    const current = (await readStored(credential.accountId)).credential
    if (current.expires > Date.now() && (current.access !== credential.access || current.expires - Date.now() > 60_000)) {
      return current
    }
  }
  const current = (await readStored(credential.accountId)).credential
  if (current.expires > Date.now()) return current
  throw renewalUnavailable()
}

/** Provider entry for generateReply: apiKey is the decrypted credential. */
export async function generateChatGpt(
  args: ProviderArgs,
  stream?: { onText: (soFar: string) => void; signal?: AbortSignal },
): Promise<ProviderResult> {
  const credential = await freshCredential(parseCredential(args.apiKey))
  return generateWithCredential(credential, args, stream)
}
