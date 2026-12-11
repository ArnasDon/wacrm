import { AiError, type AiProvider } from '../types'
import { normalizeOpenAiCompatibleBaseUrl } from './openai-compatible'

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'

function invalidEndpoint(message: string): never {
  throw new AiError(message, { code: 'invalid_base_url', status: 400 })
}

function cloudUrl(value: string): URL {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return invalidEndpoint('Enter a valid HTTPS provider endpoint.')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port) {
    return invalidEndpoint('Provider endpoints must use HTTPS without credentials, query parameters, fragments, or custom ports.')
  }
  return url
}

export function normalizeAiBaseUrl(provider: AiProvider, value: string): string | null {
  if (provider === 'openai_compatible') {
    normalizeOpenAiCompatibleBaseUrl(value)
    return value.trim()
  }
  if (provider === 'azure_ai') {
    const url = cloudUrl(value)
    const allowed = ['.openai.azure.com', '.services.ai.azure.com', '.cognitiveservices.azure.com']
    const path = url.pathname.replace(/\/+$/, '')
    if (!allowed.some((suffix) => url.hostname.endsWith(suffix)) || !['', '/openai/v1', '/openai/v1/chat/completions'].includes(path)) {
      return invalidEndpoint('Use your Azure resource endpoint or its /openai/v1 endpoint. Legacy deployment URLs with api-version are not supported.')
    }
    return url.origin + '/openai/v1'
  }
  if (provider === 'amazon_bedrock') {
    const url = cloudUrl(value)
    if (!/^bedrock-runtime\.[a-z]{2}(?:-[a-z]+)+-\d\.amazonaws\.com$/.test(url.hostname) || url.pathname !== '/') {
      return invalidEndpoint('Enter a valid Amazon Bedrock runtime endpoint for your AWS region.')
    }
    return url.origin
  }
  return null
}
