import { isDeliverableUrl } from '@/lib/webhooks/ssrf'
import { normalizeOpenAiBaseUrl } from './base-url'

/**
 * Server-only validation for a user-supplied OpenAI-compatible base URL
 * before saving or calling it. Enforces `https:` and blocks
 * private/loopback/metadata addresses via `isDeliverableUrl` unless
 * `AI_ALLOW_PRIVATE_BASE_URL=true` (for self-hosted local Ollama/vLLM).
 */
export async function validateOpenAiBaseUrl(
  raw: string,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const normalized = normalizeOpenAiBaseUrl(raw)
  if (!normalized) {
    return { ok: false, error: 'Base URL is required.' }
  }

  let parsed: URL
  try {
    parsed = new URL(normalized)
  } catch {
    return { ok: false, error: 'Base URL must be a valid URL.' }
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Base URL must not contain credentials.' }
  }

  const allowPrivate = process.env.AI_ALLOW_PRIVATE_BASE_URL === 'true'
  if (allowPrivate) {
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'Base URL must use http:// or https://.' }
    }
    return { ok: true, url: normalized }
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Base URL must use https://.' }
  }

  if (!(await isDeliverableUrl(parsed.toString()))) {
    return {
      ok: false,
      error: 'Base URL must resolve to a publicly routable host.',
    }
  }

  return { ok: true, url: normalized }
}

