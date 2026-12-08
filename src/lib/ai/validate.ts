import { generateReply } from './generate'
import { VALIDATION_MAX_OUTPUT_TOKENS } from './defaults'
import type { AiConfig } from './types'

/**
 * Cheap liveness + auth check: one tiny generation against the
 * configured provider/model with the caller's key. Throws `AiError`
 * (invalid_key / rate_limited / network / timeout) on failure, resolves
 * on success. Used by the settings "Test key" button and by the
 * post-save check in POST /api/ai/config — a failed ping there is
 * advisory (reported as a warning), never a reason to refuse the save.
 * The ping runs with a larger token budget than a normal reply:
 * reasoning models can spend the reply budget on chain-of-thought
 * before emitting any content, and with MAX_OUTPUT_TOKENS they
 * truncate with finish_reason: length and no content at all.
 */
export async function validateAiCredentials(config: AiConfig): Promise<void> {
  await generateReply({
    config,
    systemPrompt: 'You are a connectivity check. Reply with the single word: OK.',
    messages: [{ role: 'user', content: 'ping' }],
    maxTokens: VALIDATION_MAX_OUTPUT_TOKENS,
  })
}
