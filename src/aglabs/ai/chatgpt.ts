// AG LABS: "Entrar com ChatGPT" — an account's ChatGPT Plus/Pro
// subscription as the AI provider, through the backend the Codex CLI uses.
//
// Sign-in is the device-code flow, so nothing has to redirect back to this
// server: the admin types a short code at auth.openai.com/codex/device.
// Same protocol as Rakazo (pi-chatgpt-device-code.ts, Apache-2.0) and the
// pi-ai openai-codex provider (MIT). The credential (access + refresh
// token) is stored like an API key, AES-GCM-encrypted in
// ai_configs.api_key, as the JSON below; chatgpt-store.ts refreshes it.
//
// This module is the protocol only (no database), so it can be tested.
import { AiError, type AiUsage, type ProviderResult } from '@/lib/ai/types'
import { normalizeUsage, toNetworkError, type ProviderArgs } from '@/lib/ai/providers/shared'
import { readSse } from '@/aglabs/ai/stream'

const AUTH = 'https://auth.openai.com'
/** Where the admin types the code. */
export const CHATGPT_VERIFY_URL = `${AUTH}/codex/device`
/** Device-code sign-in has to be turned on here first (Segurança). */
export const CHATGPT_SECURITY_URL = 'https://chatgpt.com/#settings/Security'
// The Codex CLI's public OAuth client id; it is not a secret.
const CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'
const BACKEND = 'https://chatgpt.com/backend-api/codex'
// Pinned like Rakazo does, so the model list stays stable.
const CLIENT_VERSION = '0.169.1'
const ORIGINATOR = 'aglabs_crm'
const AUTH_CLAIMS = 'https://api.openai.com/auth'
const PROFILE_CLAIMS = 'https://api.openai.com/profile'
const REQUEST_TIMEOUT_MS = 20_000
/** How long OpenAI keeps a device code open. */
export const CHATGPT_CODE_TTL_MS = 15 * 60_000

/** Rakazo's recommendation for subscriptions, run with low reasoning effort. */
export const CHATGPT_DEFAULT_MODEL = 'gpt-6.1-sol'
/** Offered when the account's own list can't be read. */
export const CHATGPT_FALLBACK_MODELS = ['gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-6.2-sol']

export interface ChatGptCredential {
  v: 1
  access: string
  refresh: string
  /** Access token expiry, ms since epoch. */
  expires: number
  /** Sent as chatgpt-account-id. */
  chatgptAccountId: string
  /** The CRM account that owns it, so a refreshed token can be saved. */
  accountId: string
  email: string | null
}

interface TokenResponse {
  access_token?: unknown
  refresh_token?: unknown
  id_token?: unknown
  expires_in?: unknown
}

const reconnect = () =>
  new AiError('A conexão com o ChatGPT expirou ou foi desfeita. Conecte de novo em Agente.', {
    code: 'invalid_key',
    status: 401,
  })

/** The claims of a JWT, without checking the signature (OpenAI checks it). */
export function jwtClaims(token: string): Record<string, unknown> | null {
  const part = token.split('.')[1]
  if (!part) return null
  try {
    const json = Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
    const claims = JSON.parse(json)
    return claims && typeof claims === 'object' ? (claims as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function claim(claims: Record<string, unknown> | null, ns: string, key: string): string | null {
  const scoped = claims?.[ns]
  const value =
    scoped && typeof scoped === 'object' ? (scoped as Record<string, unknown>)[key] : claims?.[key]
  return typeof value === 'string' && value.trim() ? value : null
}

/** A credential from the token endpoint's answer, for the CRM account. */
export function credentialFromTokens(json: TokenResponse, accountId: string, previous?: ChatGptCredential): ChatGptCredential {
  const { access_token: access, refresh_token: refresh, id_token: idToken, expires_in: expiresIn } = json
  if (typeof access !== 'string' || typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new AiError('O ChatGPT devolveu uma credencial inválida.', { code: 'provider_error', status: 502 })
  }
  // A refresh may keep the same refresh token.
  const refreshToken = typeof refresh === 'string' && refresh ? refresh : previous?.refresh
  if (!refreshToken) {
    throw new AiError('O ChatGPT devolveu uma credencial inválida.', { code: 'provider_error', status: 502 })
  }
  const accessClaims = jwtClaims(access)
  const chatgptAccountId = claim(accessClaims, AUTH_CLAIMS, 'chatgpt_account_id') ?? previous?.chatgptAccountId
  if (!chatgptAccountId) {
    throw new AiError('A conta do ChatGPT não veio na credencial.', { code: 'provider_error', status: 502 })
  }
  const idClaims = typeof idToken === 'string' ? jwtClaims(idToken) : null
  const email =
    (typeof idClaims?.email === 'string' ? idClaims.email : null) ??
    claim(accessClaims, PROFILE_CLAIMS, 'email') ??
    previous?.email ??
    null
  return {
    v: 1,
    access,
    refresh: refreshToken,
    expires: Date.now() + expiresIn * 1000,
    chatgptAccountId,
    accountId,
    email,
  }
}

export function serializeCredential(credential: ChatGptCredential): string {
  return JSON.stringify(credential)
}

/** The stored credential; a damaged one asks for a new sign-in. */
export function parseCredential(raw: string): ChatGptCredential {
  try {
    const c = JSON.parse(raw) as Partial<ChatGptCredential>
    if (
      c?.v === 1 &&
      typeof c.access === 'string' &&
      typeof c.refresh === 'string' &&
      typeof c.expires === 'number' &&
      typeof c.chatgptAccountId === 'string' &&
      typeof c.accountId === 'string'
    ) {
      return { ...c, email: typeof c.email === 'string' ? c.email : null } as ChatGptCredential
    }
  } catch {
    // fall through
  }
  throw reconnect()
}

async function post(url: string, body: string, type: string): Promise<Response> {
  try {
    return await fetch(url, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': type },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: 'no-store',
    })
  } catch (err) {
    throw toNetworkError(err)
  }
}

/** The OAuth error name an answer carries, if any (never free text). */
async function errorCode(res: Response): Promise<string | null> {
  const json = (await res.json().catch(() => null)) as { error?: unknown } | null
  const error = json?.error
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : error
  return typeof code === 'string' && /^[a-z_]{1,64}$/.test(code) ? code : null
}

/** Step 1: a code for the admin to type at CHATGPT_VERIFY_URL. */
export async function requestDeviceCode(): Promise<{ deviceAuthId: string; userCode: string; intervalMs: number }> {
  const res = await post(`${AUTH}/api/accounts/deviceauth/usercode`, JSON.stringify({ client_id: CLIENT_ID }), 'application/json')
  if (!res.ok) {
    throw new AiError(`O ChatGPT não gerou o código (status ${res.status}). Tente de novo.`, {
      code: 'provider_error',
      status: 502,
    })
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
  const interval = Number(json?.interval)
  if (typeof json?.device_auth_id !== 'string' || typeof json?.user_code !== 'string') {
    throw new AiError('O ChatGPT não gerou o código. Tente de novo.', { code: 'provider_error', status: 502 })
  }
  return {
    deviceAuthId: json.device_auth_id,
    userCode: json.user_code,
    intervalMs: Number.isFinite(interval) && interval > 0 ? Math.max(1000, interval * 1000) : 5000,
  }
}

export type DevicePoll =
  | { status: 'pending' | 'slow_down' | 'denied' }
  | { status: 'complete'; code: string; verifier: string }

/** Step 2, repeated every interval: has the admin approved the code? */
export async function pollDeviceCode(deviceAuthId: string, userCode: string): Promise<DevicePoll> {
  const res = await post(
    `${AUTH}/api/accounts/deviceauth/token`,
    JSON.stringify({ device_auth_id: deviceAuthId, user_code: userCode }),
    'application/json',
  )
  if (res.ok) {
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (typeof json?.authorization_code !== 'string' || typeof json?.code_verifier !== 'string') {
      throw new AiError('O ChatGPT respondeu sem o código de autorização.', { code: 'provider_error', status: 502 })
    }
    return { status: 'complete', code: json.authorization_code, verifier: json.code_verifier }
  }
  const code = await errorCode(res)
  if (code === 'deviceauth_authorization_pending') return { status: 'pending' }
  if (code === 'slow_down') return { status: 'slow_down' }
  if (code === 'access_denied' || code === 'expired_token') return { status: 'denied' }
  // Not approved yet, as OpenAI answers before the code is used.
  if (res.status === 403 || res.status === 404) return { status: 'pending' }
  if (res.status >= 500 || res.status === 429) return { status: 'pending' }
  throw new AiError(`O login no ChatGPT falhou (status ${res.status}).`, { code: 'provider_error', status: 502 })
}

/** Step 3: the approved code for tokens. The code is single-use. */
export async function exchangeDeviceCode(code: string, verifier: string): Promise<TokenResponse> {
  const res = await post(
    `${AUTH}/oauth/token`,
    new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: CLIENT_ID,
      code,
      code_verifier: verifier,
      redirect_uri: `${AUTH}/deviceauth/callback`,
    }).toString(),
    'application/x-www-form-urlencoded',
  )
  if (!res.ok) {
    throw new AiError(`O ChatGPT recusou o login (status ${res.status}). Gere um código novo.`, {
      code: 'provider_error',
      status: 502,
    })
  }
  return (await res.json().catch(() => ({}))) as TokenResponse
}

/** A new access token. Refresh tokens rotate: save the answer before using it. */
export async function refreshTokens(refresh: string): Promise<TokenResponse> {
  const res = await post(
    `${AUTH}/oauth/token`,
    new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: CLIENT_ID }).toString(),
    'application/x-www-form-urlencoded',
  )
  if (res.status === 400 || res.status === 401) throw reconnect()
  if (!res.ok) {
    throw new AiError(`O ChatGPT não renovou o acesso (status ${res.status}). Tente de novo.`, {
      code: 'provider_error',
      status: 502,
    })
  }
  return (await res.json().catch(() => ({}))) as TokenResponse
}

function headers(credential: ChatGptCredential, accept: string): Record<string, string> {
  return {
    authorization: `Bearer ${credential.access}`,
    'chatgpt-account-id': credential.chatgptAccountId,
    originator: ORIGINATOR,
    accept,
  }
}

/** The models this subscription can call, best first; null when unreadable. */
export async function listChatGptModels(credential: ChatGptCredential): Promise<string[] | null> {
  let res: Response
  try {
    res = await fetch(`${BACKEND}/models?client_version=${CLIENT_VERSION}`, {
      headers: headers(credential, 'application/json'),
      signal: AbortSignal.timeout(12_000),
      cache: 'no-store',
    })
  } catch {
    return null
  }
  if (res.status === 401 || res.status === 403) throw reconnect()
  if (!res.ok) return null
  const json = (await res.json().catch(() => null)) as { models?: unknown } | null
  if (!Array.isArray(json?.models)) return null
  const slugs = json.models
    .filter(
      (m): m is { slug: string } =>
        !!m &&
        typeof m === 'object' &&
        (m as Record<string, unknown>).visibility === 'list' &&
        (m as Record<string, unknown>).supported_in_api === true &&
        typeof (m as Record<string, unknown>).slug === 'string' &&
        /^[\x21-\x7e]{1,128}$/.test((m as Record<string, unknown>).slug as string),
    )
    .map((m) => m.slug)
  return slugs.length > 0 ? slugs : null
}

interface CodexEvent {
  type?: string
  delta?: string
  message?: string
  code?: string
  response?: {
    usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number }
    output?: { type?: string; content?: { type?: string; text?: string }[] }[]
    error?: { message?: string; code?: string }
    incomplete_details?: { reason?: string }
  }
}

/** The reply text and usage from the backend's event stream. `onText`
 *  gets the text written so far after each piece (Tom's streamed chat). */
export async function readCodexStream(
  body: ReadableStream<Uint8Array>,
  onText?: (soFar: string) => void,
): Promise<{ text: string; usage: AiUsage | null }> {
  let text = ''
  let finalText = ''
  let usage: AiUsage | null = null
  let finished = false

  const handle = (data: string) => {
    if (!data || data === '[DONE]') return
    let event: CodexEvent
    try {
      event = JSON.parse(data) as CodexEvent
    } catch {
      return
    }
    switch (event.type) {
      case 'response.output_text.delta':
        if (typeof event.delta === 'string') {
          text += event.delta
          onText?.(text)
        }
        break
      case 'response.incomplete':
        // Cut at the output limit: the JSON answer is unusable.
        throw new AiError(
          `ChatGPT: a resposta veio cortada (${event.response?.incomplete_details?.reason || 'incompleta'}).`,
          { code: 'truncated_response', status: 502 },
        )
      case 'response.completed':
        finished = true
        usage = normalizeUsage({
          prompt: event.response?.usage?.input_tokens,
          completion: event.response?.usage?.output_tokens,
          total: event.response?.usage?.total_tokens,
        })
        finalText = (event.response?.output ?? [])
          .filter((item) => item?.type === 'message')
          .flatMap((item) => item.content ?? [])
          .filter((part) => part?.type === 'output_text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('')
        break
      case 'response.failed':
        throw new AiError(
          `ChatGPT: ${event.response?.error?.message || event.response?.incomplete_details?.reason || 'a resposta falhou'}`,
          { code: 'provider_error', status: 502 },
        )
      case 'error':
        throw new AiError(`ChatGPT: ${event.message || event.code || 'erro'}`, { code: 'provider_error', status: 502 })
    }
  }

  await readSse(body, handle)
  if (!finished) {
    throw new AiError('ChatGPT: a resposta foi interrompida.', { code: 'provider_error', status: 502 })
  }
  return { text: text || finalText, usage }
}

/** An error answer from the backend as a typed AiError. */
async function backendError(res: Response): Promise<AiError> {
  const json = (await res.json().catch(() => null)) as {
    error?: { message?: string; type?: string; resets_in_seconds?: number } | string
    detail?: string
  } | null
  const error = typeof json?.error === 'object' ? json.error : null
  const detail = (typeof json?.error === 'string' ? json.error : error?.message) || json?.detail || ''
  if (res.status === 401 || res.status === 403) return reconnect()
  if (res.status === 429) {
    const minutes = error?.resets_in_seconds ? Math.ceil(error.resets_in_seconds / 60) : null
    return new AiError(
      `Limite de uso da assinatura do ChatGPT atingido${minutes ? `; libera em cerca de ${minutes} min` : ''}.`,
      { code: 'rate_limited', status: 502 },
    )
  }
  return new AiError(`ChatGPT (status ${res.status})${detail ? `: ${detail}` : ''}`, {
    code: 'provider_error',
    status: 502,
  })
}

/**
 * One reply through the subscription, with a fresh credential. The system
 * prompt goes in a leading developer item, as Codex sends it; reasoning
 * effort stays low so WhatsApp replies come back quickly.
 */
export async function generateWithCredential(
  credential: ChatGptCredential,
  args: Omit<ProviderArgs, 'apiKey' | 'baseUrl'>,
  stream?: { onText: (soFar: string) => void; signal?: AbortSignal },
): Promise<ProviderResult> {
  const input = [
    { role: 'developer', content: args.systemPrompt },
    ...args.messages.map((m, i) =>
      m.role === 'user'
        ? { role: 'user', content: [{ type: 'input_text', text: m.content }] }
        : {
            type: 'message',
            role: 'assistant',
            id: `msg_${i}`,
            status: 'completed',
            content: [{ type: 'output_text', text: m.content, annotations: [] }],
          },
    ),
  ]
  let res: Response
  try {
    res = await fetch(`${BACKEND}/responses`, {
      method: 'POST',
      headers: {
        ...headers(credential, 'text/event-stream'),
        'content-type': 'application/json',
        'OpenAI-Beta': 'responses=experimental',
      },
      body: JSON.stringify({
        model: args.model,
        input,
        store: false,
        stream: true,
        text: { verbosity: 'low' },
        reasoning: { effort: 'low' },
        tool_choice: 'auto',
        parallel_tool_calls: false,
      }),
      signal: stream?.signal
        ? AbortSignal.any([AbortSignal.timeout(args.timeoutMs), stream.signal])
        : AbortSignal.timeout(args.timeoutMs),
      cache: 'no-store',
    })
  } catch (err) {
    throw toNetworkError(err)
  }
  if (!res.ok || !res.body) throw await backendError(res)
  let result: { text: string; usage: AiUsage | null }
  try {
    result = await readCodexStream(res.body, stream?.onText)
  } catch (err) {
    if (err instanceof AiError) throw err
    throw toNetworkError(err)
  }
  if (!result.text.trim()) {
    throw new AiError('ChatGPT: resposta vazia.', { code: 'empty_response' })
  }
  return result
}
