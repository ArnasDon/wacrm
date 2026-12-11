import type { ProviderResult } from '../types'
import { normalizeAiBaseUrl, OPENROUTER_BASE_URL } from './endpoints'
import { generateOpenAiCompatible } from './openai-compatible'
import type { ProviderArgs } from './shared'

export async function generateCloudChat(provider: 'openrouter' | 'azure_ai', args: ProviderArgs): Promise<ProviderResult> {
  if (provider === 'openrouter') {
    return generateOpenAiCompatible({ ...args, baseUrl: OPENROUTER_BASE_URL }, {
      providerLabel: 'OpenRouter',
      headers: { 'X-OpenRouter-Title': 'Bookizap CRM' },
    })
  }
  return generateOpenAiCompatible({ ...args, baseUrl: normalizeAiBaseUrl(provider, args.baseUrl ?? '') }, {
    providerLabel: 'Azure AI',
    maxTokensField: 'max_completion_tokens',
  })
}
