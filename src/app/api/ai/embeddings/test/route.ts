import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt } from '@/lib/whatsapp/encryption'
import { embedTexts } from '@/lib/ai/embeddings'
import { validateOpenAiBaseUrl } from '@/lib/ai/validate-base-url'
import {
  NVIDIA_NIM_BASE_URL,
  canReuseChatCredentials,
} from '@/lib/ai/base-url'
import {
  AiError,
  EMBEDDING_DIMENSIONS,
  isAiProvider,
  isEmbeddingProvider,
} from '@/lib/ai/types'

/**
 * POST /api/ai/embeddings/test  (admin+)
 *
 * Test a candidate embedding provider/model/base_url/key without saving.
 * Supports testing with a newly entered key, the stored embeddings key,
 * or compatible chat credentials when `reuse_chat_api_key` is true.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-emb-test:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }

    if (!isEmbeddingProvider(body.provider)) {
      return NextResponse.json(
        { error: 'provider must be "openai", "nvidia", or "openai_compatible"' },
        { status: 400 },
      )
    }
    const provider = body.provider

    if (
      'dimensions' in body &&
      body.dimensions !== EMBEDDING_DIMENSIONS
    ) {
      return NextResponse.json(
        {
          error: `Embedding dimensions must be fixed at ${EMBEDDING_DIMENSIONS}.`,
          code: 'invalid_dimensions',
        },
        { status: 400 },
      )
    }

    const model = typeof body.model === 'string' ? body.model.trim() : ''
    if (!model) {
      return NextResponse.json({ error: 'model is required' }, { status: 400 })
    }
    const sendDimensions = body.send_dimensions === true

    let baseUrl: string | null = null
    if (provider === 'nvidia') {
      const rawUrl =
        typeof body.base_url === 'string' && body.base_url.trim()
          ? body.base_url.trim()
          : NVIDIA_NIM_BASE_URL
      const check = await validateOpenAiBaseUrl(rawUrl)
      if (!check.ok) {
        return NextResponse.json({ error: check.error }, { status: 400 })
      }
      baseUrl = check.url
    } else if (provider === 'openai_compatible') {
      const check = await validateOpenAiBaseUrl(
        typeof body.base_url === 'string' ? body.base_url : '',
      )
      if (!check.ok) {
        return NextResponse.json({ error: check.error }, { status: 400 })
      }
      baseUrl = check.url
    }

    const rawKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''
    const reuseChatApiKey = body.reuse_chat_api_key === true
    let apiKeyPlain = rawKey

    if (!apiKeyPlain) {
      const { data: existing } = await supabase
        .from('ai_configs')
        .select('provider, base_url, api_key, embeddings_api_key')
        .eq('account_id', accountId)
        .maybeSingle()

      if (reuseChatApiKey) {
        if (
          !existing?.api_key ||
          !isAiProvider(existing.provider) ||
          !canReuseChatCredentials({
            chatProvider: existing.provider,
            chatBaseUrl: existing.base_url ?? null,
            embeddingsProvider: provider,
            embeddingsBaseUrl: baseUrl,
          })
        ) {
          return NextResponse.json(
            {
              error:
                'Assistant credentials cannot be reused for this embedding provider or endpoint.',
              code: 'incompatible_credentials',
            },
            { status: 400 },
          )
        }
        try {
          apiKeyPlain = decrypt(existing.api_key)
        } catch {
          return NextResponse.json(
            { error: 'Stored assistant API key could not be decrypted.' },
            { status: 400 },
          )
        }
      } else {
        if (!existing?.embeddings_api_key) {
          return NextResponse.json(
            { error: 'Enter an embeddings API key to test.' },
            { status: 400 },
          )
        }
        try {
          apiKeyPlain = decrypt(existing.embeddings_api_key)
        } catch {
          return NextResponse.json(
            {
              error:
                'Stored embeddings API key could not be decrypted — re-enter your key.',
            },
            { status: 400 },
          )
        }
      }
    }

    try {
      await embedTexts(
        {
          provider,
          model,
          baseUrl,
          apiKey: apiKeyPlain,
          dimensions: EMBEDDING_DIMENSIONS,
          sendDimensions,
        },
        ['ping'],
        { inputType: 'query', maxRetries: 0 },
      )
    } catch (err) {
      if (err instanceof AiError) {
        return NextResponse.json(
          { error: err.message, code: err.code },
          { status: 400 },
        )
      }
      console.error('[ai/embeddings/test] validation error:', err)
      return NextResponse.json(
        { error: 'Could not validate the embeddings configuration.' },
        { status: 400 },
      )
    }

    return NextResponse.json({ ok: true, dimensions: EMBEDDING_DIMENSIONS })
  } catch (err) {
    return toErrorResponse(err)
  }
}
