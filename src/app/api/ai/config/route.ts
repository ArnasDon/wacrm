import { NextResponse } from 'next/server'
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import {
  deleteAiConfig,
  getAiConfig,
  isAccountMember,
  upsertAiConfig,
} from '@/lib/db/repositories/ai.repo'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { encrypt, decrypt } from '@/lib/whatsapp/encryption'
import { validateAiCredentials } from '@/lib/ai/validate'
import { embedTexts } from '@/lib/ai/embeddings'
import { AiError, type AiProvider } from '@/lib/ai/types'
import { normalizeOpenAiCompatibleBaseUrl } from '@/lib/ai/providers/openai-compatible'
import { canReuseStoredAiKey } from '@/lib/ai/stored-key'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 })
}

export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const data = await getAiConfig(accountId)
    if (!data) return NextResponse.json({ configured: false })
    return NextResponse.json({
      configured: true,
      has_key: Boolean(data.api_key),
      has_embeddings_key: Boolean(data.embeddings_api_key),
      provider: data.provider,
      model: data.model,
      base_url: data.base_url,
      system_prompt: data.system_prompt,
      is_active: data.is_active,
      auto_reply_enabled: data.auto_reply_enabled,
      auto_reply_max_per_conversation: data.auto_reply_max_per_conversation,
      handoff_agent_id: data.handoff_agent_id,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-config:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return bad(t('common.invalidRequestBody'))

    const provider = body.provider as AiProvider
    if (provider !== 'openai' && provider !== 'anthropic' && provider !== 'openai_compatible') {
      return bad(t('ai.providerInvalid'))
    }
    const model = typeof body.model === 'string' ? body.model.trim() : ''
    if (!model) return bad(t('ai.modelRequired'))

    const baseUrlProvided = 'base_url' in body
    const requestedBaseUrl = typeof body.base_url === 'string' ? body.base_url.trim() : ''
    const systemPrompt =
      typeof body.system_prompt === 'string' && body.system_prompt.trim()
        ? body.system_prompt.trim()
        : null
    const isActive = body.is_active === true
    const autoReplyEnabled = body.auto_reply_enabled === true

    let maxPer = Number(body.auto_reply_max_per_conversation)
    if (!Number.isFinite(maxPer)) maxPer = 3
    maxPer = Math.min(20, Math.max(1, Math.floor(maxPer)))

    const rawHandoff =
      typeof body.handoff_agent_id === 'string' ? body.handoff_agent_id.trim() : ''
    const handoffProvided = 'handoff_agent_id' in body
    let handoffAgentId: string | null = null
    if (rawHandoff) {
      if (!(await isAccountMember(accountId, rawHandoff))) {
        return bad(t('ai.handoffNotMember'))
      }
      handoffAgentId = rawHandoff
    }

    const rawKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''
    const rawEmbeddingsKey =
      typeof body.embeddings_api_key === 'string' ? body.embeddings_api_key.trim() : ''
    const clearEmbeddingsKey = body.embeddings_api_key === null

    const existing = await getAiConfig(accountId)

    let apiKeyPlain: string
    let baseUrl: string | null = null
    if (provider === 'openai_compatible') {
      const candidate = baseUrlProvided
        ? requestedBaseUrl
        : existing?.provider === 'openai_compatible'
          ? (existing.base_url ?? '').trim()
          : ''
      if (!candidate) return bad(t('ai.baseUrlRequired'))
      try {
        normalizeOpenAiCompatibleBaseUrl(candidate)
      } catch (err) {
        return bad(err instanceof AiError ? err.message : t('ai.baseUrlInvalid'))
      }
      baseUrl = candidate
    }
    if (rawKey) {
      apiKeyPlain = rawKey
    } else if (existing?.api_key && canReuseStoredAiKey(existing, provider, baseUrl)) {
      try {
        apiKeyPlain = decrypt(existing.api_key)
      } catch {
        return bad(t('ai.storedKeyReenter'))
      }
    } else {
      return bad(t('ai.apiKeyRequired'))
    }

    const credentialsChanged =
      !existing ||
      rawKey !== '' ||
      provider !== existing.provider ||
      model !== existing.model ||
      baseUrl !== (existing.base_url ?? null)

    if (credentialsChanged) {
      try {
        await validateAiCredentials({
          provider,
          model,
          apiKey: apiKeyPlain,
          baseUrl,
          systemPrompt,
          isActive,
          autoReplyEnabled,
          autoReplyMaxPerConversation: maxPer,
          handoffAgentId: null,
          embeddingsApiKey: null,
        })
      } catch (err) {
        if (err instanceof AiError) {
          return NextResponse.json({ error: err.message, code: err.code }, { status: 400 })
        }
        console.error('[ai/config POST] validation error:', err)
        return bad(t('ai.validateWithProviderFailed'))
      }
    }

    if (rawEmbeddingsKey) {
      try {
        await embedTexts(rawEmbeddingsKey, ['ping'])
      } catch (err) {
        if (err instanceof AiError) {
          return NextResponse.json(
            { error: t('ai.embeddingsKeyError', { message: err.message }), code: err.code },
            { status: 400 },
          )
        }
        console.error('[ai/config POST] embeddings validation error:', err)
        return bad(t('ai.validateEmbeddingsFailed'))
      }
    }

    const nextApiKey = rawKey ? encrypt(rawKey) : existing!.api_key
    const nextEmbeddingsKey = rawEmbeddingsKey
      ? encrypt(rawEmbeddingsKey)
      : clearEmbeddingsKey
        ? null
        : (existing?.embeddings_api_key ?? null)

    await upsertAiConfig(accountId, userId, {
      provider,
      model,
      apiKey: nextApiKey,
      embeddingsApiKey: nextEmbeddingsKey,
      baseUrl,
      systemPrompt,
      isActive,
      autoReplyEnabled,
      autoReplyMaxPerConversation: maxPer,
      handoffAgentId: handoffProvided ? handoffAgentId : (existing?.handoff_agent_id ?? null),
    })

    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    await deleteAiConfig(accountId)
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
