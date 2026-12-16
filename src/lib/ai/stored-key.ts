import { requiresAiEndpoint, type AiProvider } from './types'
import { normalizeAiBaseUrl } from './providers/endpoints'
import { normalizeOpenAiCompatibleBaseUrl } from './providers/openai-compatible'

export interface StoredAiCredentials {
  provider: AiProvider
  base_url: string | null
}

function sameEndpoint(a: string | null, b: string | null, provider: AiProvider): boolean {
  try {
    if (provider !== 'openai_compatible') return normalizeAiBaseUrl(provider, a ?? '') === normalizeAiBaseUrl(provider, b ?? '')
    return (
      normalizeOpenAiCompatibleBaseUrl(a ?? '') ===
      normalizeOpenAiCompatibleBaseUrl(b ?? '')
    )
  } catch {
    return false
  }
}

export function canReuseStoredAiKey(
  stored: StoredAiCredentials | null | undefined,
  provider: AiProvider,
  baseUrl: string | null,
): boolean {
  if (!stored || stored.provider !== provider) return false
  if (!requiresAiEndpoint(provider)) return true
  return sameEndpoint(stored.base_url, baseUrl, provider)
}
