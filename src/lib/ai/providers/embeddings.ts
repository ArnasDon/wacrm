import {
  AiError,
  EMBEDDING_DIMENSIONS,
  type EmbeddingInputType,
  type EmbeddingProvider,
} from '../types'
import {
  NVIDIA_NIM_BASE_URL,
  OPENAI_API_BASE_URL,
  buildEmbeddingsUrl,
} from '../base-url'
import { validateOpenAiBaseUrl } from '../validate-base-url'

// ============================================================
// Provider adapters for knowledge-base embeddings.
//
// Each provider's endpoint construction, auth headers, request body
// shaping (e.g. NVIDIA NIM `input_type`), and response parsing live
// here so the rest of the application stays provider-agnostic.
// ============================================================

export interface EmbeddingPayloadArgs {
  model: string
  input: string[]
  dimensions: typeof EMBEDDING_DIMENSIONS
  inputType?: EmbeddingInputType
  sendDimensions?: boolean
}

export interface EmbeddingAdapter {
  readonly id: EmbeddingProvider
  readonly label: string
  readonly supportsInputType: boolean
  resolveEndpoint(baseUrl: string | null): Promise<string>
  buildHeaders(apiKey: string): Record<string, string>
  buildPayload(args: EmbeddingPayloadArgs): Record<string, unknown>
  parseResponse(
    data: unknown,
    expectedCount: number,
    expectedDimensions: number,
  ): number[][]
}

interface RawEmbeddingItem {
  embedding?: unknown
  index?: unknown
}

function bearerHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  }
}

export function parseOpenAiCompatibleEmbeddingsResponse(
  data: unknown,
  expectedCount: number,
  expectedDimensions: number = EMBEDDING_DIMENSIONS,
): number[][] {
  const rows =
    data && typeof data === 'object'
      ? (data as { data?: unknown }).data
      : undefined

  if (!Array.isArray(rows) || rows.length !== expectedCount) {
    throw new AiError('Embeddings response was malformed.', {
      code: 'embeddings_malformed',
      status: 502,
    })
  }

  const typedRows = rows as RawEmbeddingItem[]
  const seenIndices = new Set<number>()
  for (const r of typedRows) {
    if (
      typeof r?.index !== 'number' ||
      !Number.isInteger(r.index) ||
      r.index < 0 ||
      r.index >= expectedCount ||
      seenIndices.has(r.index)
    ) {
      throw new AiError(
        'Embeddings response was missing or had invalid result indices.',
        {
          code: 'embeddings_malformed',
          status: 502,
        },
      )
    }
    seenIndices.add(r.index)
  }

  const ordered = [...typedRows].sort(
    (a, b) => (a.index as number) - (b.index as number),
  )

  const vectors: number[][] = []
  for (const r of ordered) {
    if (!Array.isArray(r.embedding)) {
      throw new AiError('Embeddings response missing a vector.', {
        code: 'embeddings_malformed',
        status: 502,
      })
    }
    if (r.embedding.length !== expectedDimensions) {
      throw new AiError(
        `Embeddings model returned ${r.embedding.length} dimensions, expected ${expectedDimensions}.`,
        {
          code: 'invalid_dimensions',
          status: 400,
        },
      )
    }
    const vector: number[] = []
    for (const val of r.embedding) {
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new AiError(
          'Embeddings response contained non-numeric or non-finite vector values.',
          {
            code: 'embeddings_malformed',
            status: 502,
          },
        )
      }
      vector.push(val)
    }
    vectors.push(vector)
  }

  return vectors
}

const openAiEmbeddingAdapter: EmbeddingAdapter = {
  id: 'openai',
  label: 'OpenAI embeddings',
  supportsInputType: false,
  async resolveEndpoint() {
    return buildEmbeddingsUrl(OPENAI_API_BASE_URL)
  },
  buildHeaders: bearerHeaders,
  buildPayload({ model, input, dimensions, sendDimensions }) {
    return sendDimensions ? { model, input, dimensions } : { model, input }
  },
  parseResponse: parseOpenAiCompatibleEmbeddingsResponse,
}

const nvidiaEmbeddingAdapter: EmbeddingAdapter = {
  id: 'nvidia',
  label: 'NVIDIA NIM embeddings',
  supportsInputType: true,
  async resolveEndpoint(baseUrl) {
    const candidate = baseUrl?.trim() ? baseUrl : NVIDIA_NIM_BASE_URL
    const check = await validateOpenAiBaseUrl(candidate)
    if (!check.ok) {
      throw new AiError(check.error, {
        code: 'invalid_base_url',
        status: 400,
      })
    }
    return buildEmbeddingsUrl(check.url)
  },
  buildHeaders: bearerHeaders,
  buildPayload({ model, input, dimensions, inputType, sendDimensions }) {
    return {
      model,
      input,
      input_type: inputType ?? 'passage',
      ...(sendDimensions ? { dimensions } : {}),
    }
  },
  parseResponse: parseOpenAiCompatibleEmbeddingsResponse,
}

const openAiCompatibleEmbeddingAdapter: EmbeddingAdapter = {
  id: 'openai_compatible',
  label: 'OpenAI-compatible embeddings',
  supportsInputType: false,
  async resolveEndpoint(baseUrl) {
    if (!baseUrl || !baseUrl.trim()) {
      throw new AiError(
        'Base URL is required for OpenAI-compatible embeddings.',
        {
          code: 'missing_base_url',
          status: 400,
        },
      )
    }
    const check = await validateOpenAiBaseUrl(baseUrl)
    if (!check.ok) {
      throw new AiError(check.error, {
        code: 'invalid_base_url',
        status: 400,
      })
    }
    return buildEmbeddingsUrl(check.url)
  },
  buildHeaders: bearerHeaders,
  buildPayload({ model, input, dimensions, sendDimensions }) {
    return sendDimensions ? { model, input, dimensions } : { model, input }
  },
  parseResponse: parseOpenAiCompatibleEmbeddingsResponse,
}

const ADAPTERS: Record<EmbeddingProvider, EmbeddingAdapter> = {
  openai: openAiEmbeddingAdapter,
  nvidia: nvidiaEmbeddingAdapter,
  openai_compatible: openAiCompatibleEmbeddingAdapter,
}

export function getEmbeddingAdapter(
  provider: EmbeddingProvider,
): EmbeddingAdapter {
  const adapter = ADAPTERS[provider]
  if (!adapter) {
    throw new AiError(`Unsupported embedding provider: ${String(provider)}`, {
      code: 'unsupported_provider',
      status: 400,
    })
  }
  return adapter
}
