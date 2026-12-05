import type { AiProvider, EmbeddingProvider } from './types'

// ============================================================
// Browser-safe base URL normalization & provider preset helpers
// for OpenAI-compatible providers (NVIDIA NIM, Groq, OpenRouter, etc.).
// ============================================================

export const NVIDIA_NIM_BASE_URL = 'https://integrate.api.nvidia.com/v1'
export const OPENAI_API_BASE_URL = 'https://api.openai.com/v1'

/**
 * Strip trailing slashes and a trailing `/chat/completions` or
 * `/embeddings` suffix if the user pasted the full endpoint instead of
 * the base URL.
 */
export function normalizeOpenAiBaseUrl(raw: string): string {
  let clean = raw.trim().replace(/\/+$/, '')
  const lower = clean.toLowerCase()
  if (lower.endsWith('/chat/completions')) {
    clean = clean.slice(0, -'/chat/completions'.length).replace(/\/+$/, '')
  } else if (lower.endsWith('/embeddings')) {
    clean = clean.slice(0, -'/embeddings'.length).replace(/\/+$/, '')
  }
  return clean
}

/** Build the `/chat/completions` URL from a base URL. */
export function buildChatCompletionsUrl(baseUrl: string): string {
  return `${normalizeOpenAiBaseUrl(baseUrl)}/chat/completions`
}

/** Build the `/embeddings` URL from a base URL. */
export function buildEmbeddingsUrl(baseUrl: string): string {
  return `${normalizeOpenAiBaseUrl(baseUrl)}/embeddings`
}

/** True when `baseUrl` points at NVIDIA's hosted NIM API catalog. */
export function isNvidiaBaseUrl(baseUrl: string | null | undefined): boolean {
  if (!baseUrl) return false
  try {
    const parsed = new URL(normalizeOpenAiBaseUrl(baseUrl))
    return (
      parsed.hostname.toLowerCase() === 'integrate.api.nvidia.com' &&
      parsed.pathname.replace(/\/+$/, '') === '/v1'
    )
  } catch {
    return false
  }
}

/**
 * True when the configured chat provider supports the target embedding
 * provider's endpoint so the admin can optionally reuse their chat key.
 */
export function canReuseChatCredentials(args: {
  chatProvider: AiProvider
  chatBaseUrl: string | null
  embeddingsProvider: EmbeddingProvider
  embeddingsBaseUrl: string | null
}): boolean {
  const { chatProvider, chatBaseUrl, embeddingsProvider, embeddingsBaseUrl } = args
  if (chatProvider === 'anthropic') return false
  if (chatProvider === 'openai') {
    return embeddingsProvider === 'openai'
  }
  const normalizedChatUrl = chatBaseUrl ? normalizeOpenAiBaseUrl(chatBaseUrl) : ''
  if (!normalizedChatUrl) return false

  if (embeddingsProvider === 'nvidia') {
    const targetUrl = embeddingsBaseUrl
      ? normalizeOpenAiBaseUrl(embeddingsBaseUrl)
      : NVIDIA_NIM_BASE_URL
    return isNvidiaBaseUrl(normalizedChatUrl) && normalizedChatUrl === targetUrl
  }
  if (embeddingsProvider === 'openai_compatible') {
    const targetUrl = embeddingsBaseUrl ? normalizeOpenAiBaseUrl(embeddingsBaseUrl) : ''
    return Boolean(targetUrl) && normalizedChatUrl === targetUrl
  }
  return false
}
