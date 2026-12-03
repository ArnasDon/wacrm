// ============================================================
// Browser-safe base URL normalization & provider preset helpers
// for OpenAI-compatible providers (NVIDIA NIM, Groq, OpenRouter, etc.).
// ============================================================

export const NVIDIA_NIM_BASE_URL = 'https://integrate.api.nvidia.com/v1'

/**
 * Strip trailing slashes and a trailing `/chat/completions` suffix if the
 * user pasted the full endpoint instead of the base URL.
 */
export function normalizeOpenAiBaseUrl(raw: string): string {
  let clean = raw.trim().replace(/\/+$/, '')
  if (clean.toLowerCase().endsWith('/chat/completions')) {
    clean = clean.slice(0, -'/chat/completions'.length).replace(/\/+$/, '')
  }
  return clean
}

/** Build the `/chat/completions` URL from a base URL. */
export function buildChatCompletionsUrl(baseUrl: string): string {
  return `${normalizeOpenAiBaseUrl(baseUrl)}/chat/completions`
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
