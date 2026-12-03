import { AiError, type ProviderResult } from '../types'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import {
  mergeConsecutive,
  normalizeUsage,
  providerHttpError,
  toNetworkError,
  type ProviderArgs,
} from './shared'

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'

export interface OpenAiProviderArgs extends ProviderArgs {
  /** Override the chat completions endpoint (used for OpenAI-compatible
   *  providers such as NVIDIA NIM, Groq, OpenRouter, etc.). */
  endpointUrl?: string
  /** Human-readable provider name for error messages. */
  providerLabel?: string
  /** Send `max_tokens` instead of `max_completion_tokens` — many
   *  OpenAI-compatible runners expect `max_tokens` and reject the newer
   *  OpenAI-only field. */
  useLegacyMaxTokens?: boolean
}

interface OpenAiResponse {
  choices?: { message?: { content?: string } }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
  }
}

/**
 * Call OpenAI's Chat Completions endpoint (or any OpenAI-compatible
 * endpoint) with the caller's own key. Returns the raw assistant text +
 * token usage (handoff parsing happens in `generateReply`).
 */
export async function generateOpenAi(
  args: OpenAiProviderArgs,
): Promise<ProviderResult> {
  const {
    apiKey,
    model,
    systemPrompt,
    messages,
    timeoutMs,
    endpointUrl = OPENAI_URL,
    providerLabel = 'OpenAI',
    useLegacyMaxTokens = false,
  } = args

  const tokenCap = useLegacyMaxTokens
    ? { max_tokens: MAX_OUTPUT_TOKENS }
    : { max_completion_tokens: MAX_OUTPUT_TOKENS }

  let res: Response
  try {
    res = await fetch(endpointUrl, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          ...mergeConsecutive(messages),
        ],
        ...tokenCap,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw toNetworkError(err)
  }

  if (!res.ok) {
    throw await providerHttpError(providerLabel, res)
  }

  const data = (await res.json().catch(() => null)) as OpenAiResponse | null
  const raw = data?.choices?.[0]?.message?.content
  // Strip <think>...</think> blocks emitted by reasoning models so
  // internal chain-of-thought never leaks into a WhatsApp reply.
  const text =
    typeof raw === 'string'
      ? raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
      : ''
  if (!text) {
    throw new AiError(`${providerLabel} returned an empty response.`, {
      code: 'empty_response',
    })
  }
  const usage = normalizeUsage({
    prompt: data?.usage?.prompt_tokens,
    completion: data?.usage?.completion_tokens,
    total: data?.usage?.total_tokens,
  })
  return { text, usage }
}
