// AG LABS: "Entrar com ChatGPT" for the customer-service agent and the
// assistant (src/aglabs/ai/chatgpt.ts). Device-code sign-in driven by the
// browser: `start` returns the code to type at OpenAI plus a sealed ticket
// (the device id never reaches the page in clear), `poll` asks OpenAI once
// per call and, once approved, saves the subscription as the account's AI
// provider. GET reports the connection and the models it can use.
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { AiError } from '@/lib/ai/types'
import {
  CHATGPT_CODE_TTL_MS,
  CHATGPT_DEFAULT_MODEL,
  CHATGPT_FALLBACK_MODELS,
  CHATGPT_SECURITY_URL,
  CHATGPT_VERIFY_URL,
  credentialFromTokens,
  exchangeDeviceCode,
  listChatGptModels,
  parseCredential,
  pollDeviceCode,
  requestDeviceCode,
} from '@/aglabs/ai/chatgpt'
import { freshCredential, sealCredential } from '@/aglabs/ai/chatgpt-store'

const POLL_LIMIT = { limit: 40, windowMs: 60_000 }

interface Ticket {
  d: string
  u: string
  a: string
  x: number
}

function aiFailure(err: unknown) {
  if (err instanceof AiError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status === 401 ? 401 : 502 })
  }
  return toErrorResponse(err)
}

/** The model to save: the one asked for when the account can use it. */
function pickModel(requested: unknown, models: string[] | null): string {
  const list = models ?? CHATGPT_FALLBACK_MODELS
  if (typeof requested === 'string' && list.includes(requested)) return requested
  return list.includes(CHATGPT_DEFAULT_MODEL) ? CHATGPT_DEFAULT_MODEL : list[0]
}

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { data } = await supabase
      .from('ai_configs')
      .select('provider, model, api_key')
      .eq('account_id', accountId)
      .maybeSingle()
    if (!data || data.provider !== 'chatgpt' || !data.api_key) {
      return NextResponse.json({ connected: false }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const credential = await freshCredential(parseCredential(decrypt(data.api_key)))
    const models = await listChatGptModels(credential)
    return NextResponse.json(
      { connected: true, email: credential.email, model: data.model, models: models ?? CHATGPT_FALLBACK_MODELS },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return aiFailure(err)
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null

    if (body?.action === 'start') {
      const limit = checkRateLimit(`aglabs-chatgpt-start:${userId}`, RATE_LIMITS.adminAction)
      if (!limit.success) return rateLimitResponse(limit)
      const device = await requestDeviceCode()
      const expiresAt = Date.now() + CHATGPT_CODE_TTL_MS
      const ticket = encrypt(JSON.stringify({ d: device.deviceAuthId, u: device.userCode, a: accountId, x: expiresAt } satisfies Ticket))
      return NextResponse.json({
        ticket,
        userCode: device.userCode,
        verifyUrl: CHATGPT_VERIFY_URL,
        securityUrl: CHATGPT_SECURITY_URL,
        intervalMs: device.intervalMs,
        expiresAt,
      })
    }

    if (body?.action === 'poll') {
      const limit = checkRateLimit(`aglabs-chatgpt-poll:${userId}`, POLL_LIMIT)
      if (!limit.success) return NextResponse.json({ status: 'pending', slowDown: true })
      let ticket: Ticket
      try {
        ticket = JSON.parse(decrypt(String(body.ticket ?? ''))) as Ticket
      } catch {
        return NextResponse.json({ status: 'expired' })
      }
      if (ticket.a !== accountId || !(ticket.x > Date.now())) return NextResponse.json({ status: 'expired' })

      const answer = await pollDeviceCode(ticket.d, ticket.u)
      if (answer.status !== 'complete') {
        if (answer.status === 'denied') return NextResponse.json({ status: 'expired' })
        return NextResponse.json({ status: 'pending', slowDown: answer.status === 'slow_down' })
      }

      const credential = credentialFromTokens(await exchangeDeviceCode(answer.code, answer.verifier), accountId)
      const models = await listChatGptModels(credential).catch(() => null)
      const model = pickModel(body.model, models)
      const apiKey = sealCredential(credential)

      const { data: existing } = await supabase.from('ai_configs').select('id').eq('account_id', accountId).maybeSingle()
      if (existing) {
        const { error } = await supabase
          .from('ai_configs')
          // Reconnecting must not turn a paused service back on.
          .update({ provider: 'chatgpt', model, base_url: null, api_key: apiKey })
          .eq('account_id', accountId)
        if (error) throw error
      } else {
        // A first connection: the business description from the
        // onboarding becomes the agent's context.
        const [{ data: account }, { data: assistant }] = await Promise.all([
          supabase.from('accounts').select('name').eq('id', accountId).maybeSingle(),
          supabase.from('aglabs_assistant').select('business_summary').eq('account_id', accountId).maybeSingle(),
        ])
        const summary = (assistant?.business_summary as string | null)?.trim()
        const { error } = await supabase.from('ai_configs').insert({
          account_id: accountId,
          created_by: userId,
          provider: 'chatgpt',
          model,
          base_url: null,
          api_key: apiKey,
          system_prompt: summary ? `${account?.name ?? 'A empresa'}: ${summary}` : null,
          is_active: true,
          auto_reply_enabled: false,
          auto_reply_max_per_conversation: 3,
        })
        if (error) throw error
      }
      return NextResponse.json({
        status: 'connected',
        email: credential.email,
        model,
        models: models ?? CHATGPT_FALLBACK_MODELS,
      })
    }

    return NextResponse.json({ error: 'invalid_action' }, { status: 400 })
  } catch (err) {
    console.error('[aglabs/chatgpt] failed', err instanceof Error ? err.message : err)
    return aiFailure(err)
  }
}
