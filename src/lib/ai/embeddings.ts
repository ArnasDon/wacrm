import {
  AiError,
  EMBEDDING_DIMENSIONS,
  isEmbeddingProvider,
  type EmbeddingConfig,
  type EmbeddingInputType,
} from './types'
import {
  EMBEDDING_MAX_RETRIES,
  MAX_EMBEDDING_BATCH_SIZE,
  MAX_EMBEDDING_INPUTS_PER_CALL,
  MAX_EMBEDDING_INPUT_CHARS,
  aiRequestTimeoutMs,
} from './defaults'
import { getEmbeddingAdapter } from './providers/embeddings'
import { providerHttpError, toNetworkError } from './providers/shared'

export const EMBEDDING_MODEL = 'text-embedding-3-small'
export { EMBEDDING_DIMENSIONS }

const DEFAULT_RETRY_DELAY_MS = 250

export interface EmbedTextsOptions {
  inputType?: EmbeddingInputType
  maxRetries?: number
  retryDelayMs?: number
}

/** Format a vector for a pgvector column / RPC param: `[0.1,0.2,...]`.
 *  PostgREST casts this text literal to `vector`; a raw JS array does
 *  not cast reliably. */
export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(',')}]`
}

/** Strip secrets and cap length before surfacing or persisting provider errors. */
export function sanitizeEmbeddingError(
  message: string,
  apiKey?: string,
): string {
  let clean = message
  if (apiKey && apiKey.trim()) {
    clean = clean.split(apiKey.trim()).join('[REDACTED]')
  }
  clean = clean
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:sk|nvapi)-[A-Za-z0-9._-]{8,}\b/g, '[REDACTED]')
    .replace(/[\r\n]+/g, ' ')
    .trim()
  if (clean.length > 240) {
    clean = `${clean.slice(0, 237)}...`
  }
  return clean || 'Embedding request failed.'
}

function validateEmbeddingConfigAndInputs(
  config: EmbeddingConfig,
  inputs: string[],
): void {
  if (!isEmbeddingProvider(config.provider)) {
    throw new AiError(
      `Unsupported embedding provider: ${String(config.provider)}`,
      { code: 'unsupported_provider', status: 400 },
    )
  }
  if (!config.apiKey || !config.apiKey.trim()) {
    throw new AiError('Embeddings API key is required.', {
      code: 'missing_api_key',
      status: 400,
    })
  }
  if (!config.model || !config.model.trim()) {
    throw new AiError('Embeddings model is required.', {
      code: 'missing_model',
      status: 400,
    })
  }
  if (config.dimensions !== EMBEDDING_DIMENSIONS) {
    throw new AiError(
      `Embedding dimensions must be fixed at ${EMBEDDING_DIMENSIONS}.`,
      { code: 'invalid_dimensions', status: 400 },
    )
  }
  if (inputs.length > MAX_EMBEDDING_INPUTS_PER_CALL) {
    throw new AiError(
      `Too many embedding inputs in one call (max ${MAX_EMBEDDING_INPUTS_PER_CALL}).`,
      { code: 'input_too_large', status: 400 },
    )
  }
  for (let i = 0; i < inputs.length; i += 1) {
    if (typeof inputs[i] !== 'string') {
      throw new AiError('Embedding input must be a string.', {
        code: 'invalid_input',
        status: 400,
      })
    }
    if (inputs[i].length > MAX_EMBEDDING_INPUT_CHARS) {
      throw new AiError(
        `Embedding input #${i + 1} exceeds the ${MAX_EMBEDDING_INPUT_CHARS}-character limit.`,
        { code: 'input_too_large', status: 400 },
      )
    }
  }
}

function isRetryableError(err: AiError, status?: number): boolean {
  if (
    err.code === 'rate_limited' ||
    err.code === 'timeout' ||
    err.code === 'network_error'
  ) {
    return true
  }
  return typeof status === 'number' && status >= 500 && status < 600
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Embed a list of strings using the configured provider adapter, preserving
 * input order. Validates endpoints immediately before outbound requests,
 * batches requests, retries transient errors, and enforces 1536-dim finite
 * vectors.
 */
export async function embedTexts(
  config: EmbeddingConfig,
  inputs: string[],
  opts: EmbedTextsOptions = {},
): Promise<number[][]> {
  if (inputs.length === 0) return []
  validateEmbeddingConfigAndInputs(config, inputs)

  const adapter = getEmbeddingAdapter(config.provider)
  const timeoutMs = aiRequestTimeoutMs()
  const maxRetries = Math.max(0, opts.maxRetries ?? EMBEDDING_MAX_RETRIES)
  const retryDelayMs = Math.max(0, opts.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS)
  const model = config.model.trim()
  const apiKey = config.apiKey.trim()
  const out: number[][] = []

  for (
    let start = 0;
    start < inputs.length;
    start += MAX_EMBEDDING_BATCH_SIZE
  ) {
    const batch = inputs.slice(start, start + MAX_EMBEDDING_BATCH_SIZE)
    const payload = adapter.buildPayload({
      model,
      input: batch,
      dimensions: config.dimensions,
      inputType: opts.inputType,
      sendDimensions: config.sendDimensions,
    })

    let attempt = 0
    while (true) {
      // Validate endpoint immediately before every outbound fetch (blocks SSRF / DNS changes).
      const endpointUrl = await adapter.resolveEndpoint(config.baseUrl)

      let res: Response
      try {
        res = await fetch(endpointUrl, {
          method: 'POST',
          redirect: 'manual',
          headers: adapter.buildHeaders(apiKey),
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (err) {
        const netErr = toNetworkError(err)
        const sanitized = new AiError(
          sanitizeEmbeddingError(netErr.message, apiKey),
          { code: netErr.code, status: netErr.status },
        )
        if (attempt < maxRetries && isRetryableError(sanitized)) {
          attempt += 1
          await sleep(retryDelayMs * attempt)
          continue
        }
        throw sanitized
      }

      if (res.status >= 300 && res.status < 400) {
        throw new AiError(
          `${adapter.label} attempted an unsafe redirect.`,
          { code: 'unsafe_redirect', status: 400 },
        )
      }

      if (!res.ok) {
        const httpErr = await providerHttpError(adapter.label, res)
        const sanitized = new AiError(
          sanitizeEmbeddingError(httpErr.message, apiKey),
          { code: httpErr.code, status: httpErr.status },
        )
        if (attempt < maxRetries && isRetryableError(sanitized, res.status)) {
          attempt += 1
          await sleep(retryDelayMs * attempt)
          continue
        }
        throw sanitized
      }

      const data = await res.json().catch(() => null)
      const vectors = adapter.parseResponse(
        data,
        batch.length,
        config.dimensions,
      )
      out.push(...vectors)
      break
    }
  }

  return out
}
