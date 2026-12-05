import { NextResponse } from 'next/server'
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { encrypt, decrypt } from '@/lib/whatsapp/encryption'
import { validateAiCredentials } from '@/lib/ai/validate'
import { isMissingSchemaError } from '@/lib/ai/config'
import { EMBEDDING_MODEL, embedTexts } from '@/lib/ai/embeddings'
import { validateOpenAiBaseUrl } from '@/lib/ai/validate-base-url'
import {
  NVIDIA_NIM_BASE_URL,
  canReuseChatCredentials,
  normalizeOpenAiBaseUrl,
} from '@/lib/ai/base-url'
import { isEmbeddingSpaceMismatch } from '@/lib/ai/knowledge'
import {
  AiError,
  EMBEDDING_DIMENSIONS,
  isAiProvider,
  isEmbeddingProvider,
  type EmbeddingProvider,
} from '@/lib/ai/types'

function bad(message: string, code?: string) {
  return NextResponse.json(
    code ? { error: message, code } : { error: message },
    { status: 400 },
  )
}

function normalizeStoredEmbeddingsBaseUrl(
  provider: EmbeddingProvider,
  baseUrl: string | null | undefined,
): string | null {
  if (provider === 'openai') return null
  const trimmed = typeof baseUrl === 'string' ? baseUrl.trim() : ''
  if (trimmed) return normalizeOpenAiBaseUrl(trimmed)
  return provider === 'nvidia' ? NVIDIA_NIM_BASE_URL : null
}

/**
 * GET /api/ai/config
 *
 * Any member may read the config so the inbox/settings can reflect
 * whether AI is set up. Encrypted keys are NEVER returned — only
 * `has_key` / `has_embeddings_key` flags.
 */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()

    let { data, error } = await supabase
      .from('ai_configs')
      .select(
        'provider, base_url, model, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, api_key, embeddings_api_key, embeddings_provider, embeddings_model, embeddings_base_url, embeddings_dimensions, embeddings_send_dimensions, embeddings_index_provider, embeddings_index_model, embeddings_index_base_url, embeddings_indexed_at',
      )
      .eq('account_id', accountId)
      .maybeSingle()

    let migrationPending = false
    if (error && isMissingSchemaError(error)) {
      migrationPending = true
      const legacy = await supabase
        .from('ai_configs')
        .select(
          'provider, base_url, model, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, api_key, embeddings_api_key',
        )
        .eq('account_id', accountId)
        .maybeSingle()
      data = legacy.data as typeof data
      error = legacy.error
    }

    if (error) {
      console.error('[ai/config GET] fetch error:', error)
      return NextResponse.json(
        { error: 'Failed to load AI configuration' },
        { status: 500 },
      )
    }

    if (!data) return NextResponse.json({ configured: false, migration_pending: migrationPending })
    const { api_key, embeddings_api_key, ...safe } = data
    return NextResponse.json({
      configured: true,
      migration_pending: migrationPending,
      has_key: !!api_key,
      has_embeddings_key: !!embeddings_api_key,
      ...safe,
      embeddings_provider: isEmbeddingProvider(safe.embeddings_provider)
        ? safe.embeddings_provider
        : 'openai',
      embeddings_model:
        typeof safe.embeddings_model === 'string' && safe.embeddings_model.trim()
          ? safe.embeddings_model.trim()
          : EMBEDDING_MODEL,
      embeddings_dimensions: EMBEDDING_DIMENSIONS,
      embeddings_send_dimensions: Boolean(safe.embeddings_send_dimensions),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/config  (admin+)
 *
 * Upsert the account's AI & embedding config. Validates chat and
 * embedding credentials before persisting, encrypts keys at rest, and
 * never triggers an invisible reindex when embedding settings change.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-config:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return bad('Invalid request body')

    if (!isAiProvider(body.provider)) {
      return bad('provider must be "openai", "anthropic", or "openai_compatible"')
    }
    const provider = body.provider

    let baseUrl: string | null = null
    if (provider === 'openai_compatible') {
      const baseUrlCheck = await validateOpenAiBaseUrl(
        typeof body.base_url === 'string' ? body.base_url : '',
      )
      if (!baseUrlCheck.ok) return bad(baseUrlCheck.error)
      baseUrl = baseUrlCheck.url
    }

    const model = typeof body.model === 'string' ? body.model.trim() : ''
    if (!model) return bad('model is required')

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
      const { data: member } = await supabase
        .from('profiles')
        .select('user_id')
        .eq('account_id', accountId)
        .eq('user_id', rawHandoff)
        .maybeSingle()
      if (!member) return bad('handoff_agent_id must be a member of this account')
      handoffAgentId = rawHandoff
    }

    const rawKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''

    let { data: existing, error: existingErr } = await supabase
      .from('ai_configs')
      .select(
        'id, provider, base_url, model, api_key, embeddings_api_key, embeddings_provider, embeddings_model, embeddings_base_url, embeddings_send_dimensions, embeddings_index_provider, embeddings_index_model, embeddings_index_base_url, embeddings_indexed_at',
      )
      .eq('account_id', accountId)
      .maybeSingle()

    if (existingErr && isMissingSchemaError(existingErr)) {
      const legacy = await supabase
        .from('ai_configs')
        .select('id, provider, base_url, model, api_key, embeddings_api_key')
        .eq('account_id', accountId)
        .maybeSingle()
      existing = legacy.data as typeof existing
      existingErr = legacy.error
    }

    let apiKeyPlain: string
    if (rawKey) {
      apiKeyPlain = rawKey
    } else if (existing?.api_key) {
      try {
        apiKeyPlain = decrypt(existing.api_key)
      } catch {
        return bad('Stored API key could not be decrypted — re-enter your key.')
      }
    } else {
      return bad('api_key is required')
    }

    // Independent embedding settings (preserve backward compatibility when
    // omitted from legacy payloads).
    let embeddingsProvider: EmbeddingProvider = isEmbeddingProvider(
      existing?.embeddings_provider,
    )
      ? existing.embeddings_provider
      : 'openai'
    if ('embeddings_provider' in body) {
      if (!isEmbeddingProvider(body.embeddings_provider)) {
        return bad(
          'embeddings_provider must be "openai", "nvidia", or "openai_compatible"',
        )
      }
      embeddingsProvider = body.embeddings_provider
    }

    if (
      'embeddings_dimensions' in body &&
      body.embeddings_dimensions !== EMBEDDING_DIMENSIONS
    ) {
      return bad(
        `embeddings_dimensions must be fixed at ${EMBEDDING_DIMENSIONS}.`,
        'invalid_dimensions',
      )
    }

    let embeddingsModel =
      typeof existing?.embeddings_model === 'string' &&
      existing.embeddings_model.trim()
        ? existing.embeddings_model.trim()
        : EMBEDDING_MODEL
    if ('embeddings_model' in body) {
      const candidateModel =
        typeof body.embeddings_model === 'string'
          ? body.embeddings_model.trim()
          : ''
      if (!candidateModel) return bad('embeddings_model is required')
      embeddingsModel = candidateModel
    }

    const embeddingsSendDimensions =
      'embeddings_send_dimensions' in body
        ? body.embeddings_send_dimensions === true
        : Boolean(existing?.embeddings_send_dimensions)

    let embeddingsBaseUrl: string | null = null
    if (embeddingsProvider === 'openai') {
      embeddingsBaseUrl = null
    } else if (embeddingsProvider === 'nvidia') {
      const rawEmbUrl =
        'embeddings_base_url' in body
          ? typeof body.embeddings_base_url === 'string'
            ? body.embeddings_base_url.trim()
            : ''
          : (existing?.embeddings_base_url ?? '')
      const candidateUrl = rawEmbUrl || NVIDIA_NIM_BASE_URL
      const urlCheck = await validateOpenAiBaseUrl(candidateUrl)
      if (!urlCheck.ok) return bad(`Embeddings base URL: ${urlCheck.error}`)
      embeddingsBaseUrl = urlCheck.url
    } else {
      const rawEmbUrl =
        'embeddings_base_url' in body
          ? typeof body.embeddings_base_url === 'string'
            ? body.embeddings_base_url.trim()
            : ''
          : (existing?.embeddings_base_url ?? '')
      const urlCheck = await validateOpenAiBaseUrl(rawEmbUrl)
      if (!urlCheck.ok) return bad(`Embeddings base URL: ${urlCheck.error}`)
      embeddingsBaseUrl = urlCheck.url
    }

    const rawEmbeddingsKey =
      typeof body.embeddings_api_key === 'string'
        ? body.embeddings_api_key.trim()
        : ''
    const clearEmbeddingsKey = body.embeddings_api_key === null
    const reuseChatApiKey = body.reuse_chat_api_key === true

    let embeddingsKeyToStore: string | null | undefined = undefined
    let embeddingsKeyPlainToValidate: string | null = null

    if (clearEmbeddingsKey) {
      embeddingsKeyToStore = null
    } else if (reuseChatApiKey) {
      const compatible = canReuseChatCredentials({
        chatProvider: provider,
        chatBaseUrl: baseUrl,
        embeddingsProvider,
        embeddingsBaseUrl,
      })
      if (!compatible) {
        return bad(
          'Assistant credentials cannot be reused for the selected embedding provider or endpoint.',
          'incompatible_credentials',
        )
      }
      embeddingsKeyPlainToValidate = apiKeyPlain
      embeddingsKeyToStore = encrypt(apiKeyPlain)
    } else if (rawEmbeddingsKey) {
      embeddingsKeyPlainToValidate = rawEmbeddingsKey
      embeddingsKeyToStore = encrypt(rawEmbeddingsKey)
    }

    const credentialsChanged =
      !existing ||
      rawKey !== '' ||
      provider !== existing.provider ||
      baseUrl !== (existing.base_url ?? null) ||
      model !== existing.model

    if (credentialsChanged) {
      try {
        await validateAiCredentials({
          provider,
          baseUrl,
          model,
          apiKey: apiKeyPlain,
          systemPrompt,
          isActive,
          autoReplyEnabled,
          autoReplyMaxPerConversation: maxPer,
          handoffAgentId: null,
          embeddingsApiKey: null,
          embeddingsProvider,
          embeddingsModel,
          embeddingsBaseUrl,
          embeddingsDimensions: EMBEDDING_DIMENSIONS,
          embeddingsSendDimensions,
          embeddingsIndex: {
            provider: null,
            model: null,
            baseUrl: null,
            indexedAt: null,
          },
        })
      } catch (err) {
        if (err instanceof AiError) {
          return NextResponse.json(
            { error: err.message, code: err.code },
            { status: 400 },
          )
        }
        console.error('[ai/config POST] validation error:', err)
        return bad('Could not validate the API key with the provider.')
      }
    }

    // Re-validate stored embeddings key when embedding provider/model/baseUrl changed.
    const existingEmbProvider: EmbeddingProvider = isEmbeddingProvider(
      existing?.embeddings_provider,
    )
      ? existing.embeddings_provider
      : 'openai'
    const existingEmbModel =
      typeof existing?.embeddings_model === 'string' &&
      existing.embeddings_model.trim()
        ? existing.embeddings_model.trim()
        : EMBEDDING_MODEL
    const existingEmbBaseUrl = normalizeStoredEmbeddingsBaseUrl(
      existingEmbProvider,
      existing?.embeddings_base_url,
    )

    const embeddingsSettingsChanged =
      Boolean(existing?.embeddings_api_key) &&
      !clearEmbeddingsKey &&
      (embeddingsProvider !== existingEmbProvider ||
        embeddingsModel !== existingEmbModel ||
        embeddingsBaseUrl !== existingEmbBaseUrl ||
        embeddingsSendDimensions !== Boolean(existing?.embeddings_send_dimensions))

    if (!embeddingsKeyPlainToValidate && embeddingsSettingsChanged && existing?.embeddings_api_key) {
      try {
        embeddingsKeyPlainToValidate = decrypt(existing.embeddings_api_key)
      } catch {
        return bad(
          'Stored embeddings API key could not be decrypted — re-enter your embeddings key.',
        )
      }
    }

    if (embeddingsKeyPlainToValidate) {
      try {
        await embedTexts(
          {
            provider: embeddingsProvider,
            model: embeddingsModel,
            baseUrl: embeddingsBaseUrl,
            apiKey: embeddingsKeyPlainToValidate,
            dimensions: EMBEDDING_DIMENSIONS,
            sendDimensions: embeddingsSendDimensions,
          },
          ['ping'],
          { inputType: 'query', maxRetries: 0 },
        )
      } catch (err) {
        if (err instanceof AiError) {
          return NextResponse.json(
            { error: `Embeddings key: ${err.message}`, code: err.code },
            { status: 400 },
          )
        }
        console.error('[ai/config POST] embeddings validation error:', err)
        return bad('Could not validate the embeddings configuration.')
      }
    }

    const encryptedKey = rawKey ? encrypt(rawKey) : null
    const shared: Record<string, unknown> = {
      provider,
      base_url: baseUrl,
      model,
      system_prompt: systemPrompt,
      is_active: isActive,
      auto_reply_enabled: autoReplyEnabled,
      auto_reply_max_per_conversation: maxPer,
      embeddings_provider: embeddingsProvider,
      embeddings_model: embeddingsModel,
      embeddings_base_url: embeddingsBaseUrl,
      embeddings_dimensions: EMBEDDING_DIMENSIONS,
      embeddings_send_dimensions: embeddingsSendDimensions,
    }
    if (handoffProvided) shared.handoff_agent_id = handoffAgentId
    if (embeddingsKeyToStore !== undefined) {
      shared.embeddings_api_key = embeddingsKeyToStore
    }

    if (existing) {
      const { error: upErr } = await supabase
        .from('ai_configs')
        .update(encryptedKey ? { ...shared, api_key: encryptedKey } : shared)
        .eq('account_id', accountId)
      if (upErr) {
        if (isMissingSchemaError(upErr)) {
          return bad(
            'Database migration 045_ai_embeddings_config.sql must be applied before saving embedding provider settings.',
            'migration_required',
          )
        }
        console.error('[ai/config POST] update error:', upErr)
        return NextResponse.json(
          { error: 'Failed to save AI configuration' },
          { status: 500 },
        )
      }
    } else {
      const { error: insErr } = await supabase.from('ai_configs').insert({
        account_id: accountId,
        created_by: userId,
        api_key: encryptedKey,
        ...shared,
      })
      if (insErr) {
        if (isMissingSchemaError(insErr)) {
          return bad(
            'Database migration 045_ai_embeddings_config.sql must be applied before saving embedding provider settings.',
            'migration_required',
          )
        }
        console.error('[ai/config POST] insert error:', insErr)
        return NextResponse.json(
          { error: 'Failed to save AI configuration' },
          { status: 500 },
        )
      }
    }

    const reindexRequired =
      Boolean(embeddingsKeyPlainToValidate || (existing?.embeddings_api_key && !clearEmbeddingsKey)) &&
      isEmbeddingSpaceMismatch(
        {
          provider: embeddingsProvider,
          model: embeddingsModel,
          baseUrl: embeddingsBaseUrl,
        },
        {
          provider: isEmbeddingProvider(existing?.embeddings_index_provider)
            ? existing.embeddings_index_provider
            : null,
          model: existing?.embeddings_index_model ?? null,
          baseUrl: existing?.embeddings_index_base_url ?? null,
          indexedAt: existing?.embeddings_indexed_at ?? null,
        },
      )

    return NextResponse.json({ success: true, reindex_required: reindexRequired })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * DELETE /api/ai/config  (admin+)
 */
export async function DELETE() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { error } = await supabase
      .from('ai_configs')
      .delete()
      .eq('account_id', accountId)
    if (error) {
      console.error('[ai/config DELETE] error:', error)
      return NextResponse.json(
        { error: 'Failed to delete AI configuration' },
        { status: 500 },
      )
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
