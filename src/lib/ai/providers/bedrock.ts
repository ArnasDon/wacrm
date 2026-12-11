import { AiError, type ProviderResult } from '../types'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import { isDeliverableUrl } from '@/lib/webhooks/ssrf'
import { normalizeAiBaseUrl } from './endpoints'
import { mergeConsecutive, normalizeUsage, providerHttpError, toNetworkError, type ProviderArgs } from './shared'

interface BedrockResponse {
  output?: { message?: { content?: { text?: string }[] } }
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number }
}

export async function generateBedrock(args: ProviderArgs): Promise<ProviderResult> {
  const baseUrl = normalizeAiBaseUrl('amazon_bedrock', args.baseUrl ?? '')
  const endpoint = baseUrl + '/model/' + encodeURIComponent(args.model) + '/converse'
  let deliverable = false
  try {
    deliverable = await isDeliverableUrl(endpoint)
  } catch {
    deliverable = false
  }
  if (!deliverable) throw new AiError('The Amazon Bedrock endpoint is not reachable or is blocked.', { code: 'blocked_url', status: 400 })
  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'manual',
      headers: { Authorization: 'Bearer ' + args.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system: args.systemPrompt ? [{ text: args.systemPrompt }] : [],
        messages: mergeConsecutive(args.messages).map((message) => ({ role: message.role, content: [{ text: message.content }] })),
        inferenceConfig: { maxTokens: MAX_OUTPUT_TOKENS },
      }),
      signal: AbortSignal.timeout(args.timeoutMs),
    })
  } catch (error) {
    throw toNetworkError(error)
  }
  if (!response.ok) throw await providerHttpError('Amazon Bedrock', response)
  const data = await response.json().catch(() => null) as BedrockResponse | null
  const content = data?.output?.message?.content
  const text = Array.isArray(content) ? content.filter((block) => typeof block?.text === 'string').map((block) => block.text).join('') : ''
  if (!text?.trim()) throw new AiError('Amazon Bedrock returned an empty response.', { code: 'empty_response' })
  return {
    text,
    usage: normalizeUsage({ prompt: data?.usage?.inputTokens, completion: data?.usage?.outputTokens, total: data?.usage?.totalTokens }),
  }
}
