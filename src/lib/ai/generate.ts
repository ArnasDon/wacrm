import {
  AiError,
  type AiConfig,
  type AiUsage,
  type ChatMessage,
  type GenerateResult,
} from './types'
import { HANDOFF_SENTINEL, aiRequestTimeoutMs } from './defaults'
import { generateOpenAi } from './providers/openai'
import { generateAnthropic } from './providers/anthropic'
import { isProviderContentRejection } from './providers/shared'

export interface GenerateArgs {
  config: AiConfig
  /** Fully-built system prompt (see `buildSystemPrompt`). */
  systemPrompt: string
  /** Recent conversation turns, oldest first. */
  messages: ChatMessage[]
  /** Let a customer-facing reply ask for a clearer attachment when the
   *  configured model rejects the bytes. Summaries track this separately. */
  retryWithoutRejectedAttachments?: boolean
}

/**
 * Generate the next reply from the account's configured provider.
 * Dispatches to the right adapter, then parses the handoff sentinel out
 * of the raw text. Throws `AiError` on any provider/network failure.
 */
export async function generateReply(args: GenerateArgs): Promise<GenerateResult> {
  const { config, systemPrompt, messages, retryWithoutRejectedAttachments } = args
  const timeoutMs = aiRequestTimeoutMs()
  const providerArgs = {
    store: false as const,
    apiKey: config.apiKey,
    model: config.model,
    systemPrompt,
    messages,
    timeoutMs,
  }

  const generate = config.provider === 'openai' ? generateOpenAi
    : config.provider === 'anthropic' ? generateAnthropic : null
  if (!generate) {
    throw new AiError(`Unsupported AI provider: ${config.provider}`, {
      code: 'unsupported_provider',
      status: 400,
    })
  }

  const result = await generate(providerArgs).catch((error) => {
    if (!retryWithoutRejectedAttachments || !isProviderContentRejection(error) ||
      !messages.some((message) => Array.isArray(message.content) &&
        message.content.some((part) => part.type !== 'text'))) throw error

    return generate({
      ...providerArgs,
      messages: messages.map(({ role, content }) => ({
        role,
        content: typeof content === 'string'
          ? content
          : content.map((part) => part.type === 'text'
            ? part.text
            : `[${part.type === 'image' ? 'Image' : 'Document'} attachment was unavailable to read]`).join('\n'),
      })),
    })
  })
  return parseGeneration(result.text, result.usage)
}

/**
 * Split the raw model output into `{ text, handoff, usage }`. The
 * sentinel can appear alone or trailing a partial reply; either way we
 * treat the turn as a handoff and strip the marker from any remaining
 * text. `usage` is passed straight through (null when the provider
 * didn't report it).
 */
export function parseGeneration(
  raw: string,
  usage: AiUsage | null = null,
): GenerateResult {
  const reason = raw.match(/\[\[HANDOFF:(medical|complaint|human_requested)\]\]/)?.[1] as GenerateResult['handoffReason']
  const handoff = Boolean(reason) || raw.includes(HANDOFF_SENTINEL)
  const memoryCandidates = [...raw.matchAll(/\[\[MEMORY:([a-z]+)\|([^\]\r\n]{1,160})\]\]/g)]
    .slice(0, 4).map((match) => ({ kind: match[1], value: match[2].trim() }))
  const opportunity = raw.match(/\[\[LEARNING:(gap|correction)\]\]/)?.[1] as GenerateResult['learningOpportunity']
  const text = raw.replace(/\[\[(?:HANDOFF|MEMORY|LEARNING)(?::[^\]\r\n]*)?\]\]/g, '').trim()
  return {
    text,
    handoff,
    usage,
    ...(reason ? { handoffReason: reason } : {}),
    ...(memoryCandidates.length ? { memoryCandidates } : {}),
    ...(opportunity ? { learningOpportunity: opportunity } : {}),
  }
}
