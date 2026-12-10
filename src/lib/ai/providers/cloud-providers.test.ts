import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateReply } from '../generate'
import { AiError, type AiConfig, type AiProvider } from '../types'
import { isDeliverableUrl } from '@/lib/webhooks/ssrf'
import { normalizeAiBaseUrl } from './endpoints'

vi.mock('@/lib/webhooks/ssrf', () => ({ isDeliverableUrl: vi.fn(async () => true) }))
vi.mock('@/lib/webhooks/pinned-fetch', () => ({
  pinnedFetch: (url: string, init: RequestInit) => globalThis.fetch(url, init),
  isBlockedDestinationError: () => false,
}))

function config(provider: AiProvider, baseUrl: string | null = null): AiConfig {
  return { provider, baseUrl, apiKey: 'test-secret', model: 'my-model', systemPrompt: null, isActive: true,
    autoReplyEnabled: false, autoReplyMaxPerConversation: 3, handoffAgentId: null, embeddingsApiKey: null }
}

function generate(provider: AiProvider, baseUrl: string | null = null) {
  return generateReply({ config: config(provider, baseUrl), systemPrompt: 'Business context', messages: [{ role: 'user', content: 'Hello' }] })
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ choices: [{ message: { content: 'Hello' } }] })))
  vi.mocked(isDeliverableUrl).mockResolvedValue(true)
})
afterEach(() => vi.unstubAllGlobals())

describe('cloud provider endpoint validation', () => {
  it.each(['https://demo.openai.azure.com', 'https://demo.openai.azure.com/openai/v1/', 'https://demo.openai.azure.com/openai/v1/chat/completions'])('normalizes Azure endpoint %s', (endpoint) => {
    expect(normalizeAiBaseUrl('azure_ai', endpoint)).toBe('https://demo.openai.azure.com/openai/v1')
  })
  it('accepts an Azure Foundry resource endpoint', () => {
    expect(normalizeAiBaseUrl('azure_ai', 'https://demo.services.ai.azure.com')).toBe('https://demo.services.ai.azure.com/openai/v1')
  })
  it.each(['http://demo.openai.azure.com', 'https://demo.openai.azure.com.evil.test', 'https://127.0.0.1', 'https://demo.openai.azure.com?api-version=2024-01-01', 'https://key@demo.openai.azure.com', 'https://demo.openai.azure.com/openai/deployments/model'])('rejects unsafe or legacy Azure endpoint %s', (endpoint) => {
    expect(() => normalizeAiBaseUrl('azure_ai', endpoint)).toThrow(AiError)
  })
  it.each(['us-east-1', 'ap-south-1', 'eu-west-2'])('accepts Bedrock region %s', (region) => {
    expect(normalizeAiBaseUrl('amazon_bedrock', 'https://bedrock-runtime.' + region + '.amazonaws.com')).toBe('https://bedrock-runtime.' + region + '.amazonaws.com')
  })
  it.each(['https://evil.test', 'https://bedrock-runtime.us-east-1.amazonaws.com.evil.test', 'https://bedrock-runtime.us-east-1.amazonaws.com/model/foo', 'https://bedrock-runtime.us-east-1.amazonaws.com?token=secret'])('rejects invalid Bedrock endpoint %s', (endpoint) => {
    expect(() => normalizeAiBaseUrl('amazon_bedrock', endpoint)).toThrow(AiError)
  })
})

describe('cloud generation dispatch', () => {
  it('uses the fixed OpenRouter endpoint and reports normalized usage and handoff', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ choices: [{ message: { content: 'Let me help [[HANDOFF]]' } }], usage: { prompt_tokens: 4, completion_tokens: 6, total_tokens: 10 } }))
    const result = await generate('openrouter', 'https://evil.test')
    expect(result).toEqual({ text: 'Let me help', handoff: true, usage: { promptTokens: 4, completionTokens: 6, totalTokens: 10 } })
    const [url, request] = vi.mocked(fetch).mock.calls[0]
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(request?.headers).toMatchObject({ Authorization: 'Bearer test-secret', 'X-OpenRouter-Title': 'Bookizap CRM' })
    expect(request?.redirect).toBe('manual')
  })
  it('uses Azure v1, deployment name, and completion-token limits', async () => {
    expect((await generate('azure_ai', 'https://demo.openai.azure.com')).text).toBe('Hello')
    const [url, request] = vi.mocked(fetch).mock.calls[0]
    expect(url).toBe('https://demo.openai.azure.com/openai/v1/chat/completions')
    expect(request?.headers).toMatchObject({ Authorization: 'Bearer test-secret' })
    const body = JSON.parse(request?.body as string)
    expect(body.model).toBe('my-model')
    expect(body.max_completion_tokens).toBeGreaterThan(0)
    expect(body.max_tokens).toBeUndefined()
  })
  it('uses native Bedrock Converse and decodes text blocks and usage', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ output: { message: { content: [{ text: 'Hello ' }, { text: 'there' }] } }, usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 } }))
    const result = await generate('amazon_bedrock', 'https://bedrock-runtime.ap-south-1.amazonaws.com')
    expect(result).toEqual({ text: 'Hello there', handoff: false, usage: { promptTokens: 3, completionTokens: 2, totalTokens: 5 } })
    const [url, request] = vi.mocked(fetch).mock.calls[0]
    expect(url).toBe('https://bedrock-runtime.ap-south-1.amazonaws.com/model/my-model/converse')
    expect(request?.headers).toMatchObject({ Authorization: 'Bearer test-secret' })
    expect(request?.redirect).toBe('manual')
    expect(JSON.parse(request?.body as string)).toMatchObject({ system: [{ text: 'Business context' }], messages: [{ role: 'user', content: [{ text: 'Hello' }] }], inferenceConfig: { maxTokens: expect.any(Number) } })
  })
  it('encodes Bedrock model and inference-profile identifiers as a single path segment', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ output: { message: { content: [{ text: 'OK' }] } } }))
    const cfg = config('amazon_bedrock', 'https://bedrock-runtime.us-east-1.amazonaws.com')
    cfg.model = 'arn:aws:bedrock:us-east-1:123:inference-profile/profile'
    await generateReply({ config: cfg, systemPrompt: '', messages: [{ role: 'user', content: 'Hi' }] })
    expect(vi.mocked(fetch).mock.calls[0][0]).toContain('/model/' + encodeURIComponent(cfg.model) + '/converse')
  })
  it.each(['openrouter', 'azure_ai', 'amazon_bedrock'] as const)('blocks %s before disclosing credentials when DNS is not deliverable', async (provider) => {
    vi.mocked(isDeliverableUrl).mockResolvedValue(false)
    const endpoint = provider === 'azure_ai' ? 'https://demo.openai.azure.com' : 'https://bedrock-runtime.us-east-1.amazonaws.com'
    await expect(generate(provider, endpoint)).rejects.toMatchObject({ code: 'blocked_url' })
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each([[403, 'invalid_key'], [429, 'rate_limited'], [500, 'provider_error']] as const)('maps Bedrock HTTP %s and exposes the provider error message', async (status, code) => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ message: 'Model access denied' }, { status }))
    await expect(generate('amazon_bedrock', 'https://bedrock-runtime.us-east-1.amazonaws.com')).rejects.toMatchObject({ code, message: expect.stringContaining('Model access denied') })
  })
  it.each([null, { output: { message: { content: {} } } }, { output: { message: { content: [null, { toolUse: {} }] } } }])('handles malformed Bedrock response without a TypeError', async (body) => {
    vi.mocked(fetch).mockResolvedValue(Response.json(body))
    await expect(generate('amazon_bedrock', 'https://bedrock-runtime.us-east-1.amazonaws.com')).rejects.toMatchObject({ code: 'empty_response' })
  })
  it('maps a Bedrock timeout', async () => {
    vi.mocked(fetch).mockRejectedValue(new DOMException('Timed out', 'TimeoutError'))
    await expect(generate('amazon_bedrock', 'https://bedrock-runtime.us-east-1.amazonaws.com')).rejects.toMatchObject({ code: 'timeout', status: 504 })
  })
  it('does not follow a redirect from Bedrock', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 307, headers: { Location: 'https://evil.test' } }))
    await expect(generate('amazon_bedrock', 'https://bedrock-runtime.us-east-1.amazonaws.com')).rejects.toMatchObject({ code: 'provider_error' })
    expect(vi.mocked(fetch).mock.calls).toHaveLength(1)
    expect(vi.mocked(fetch).mock.calls[0][1]?.redirect).toBe('manual')
  })
})
