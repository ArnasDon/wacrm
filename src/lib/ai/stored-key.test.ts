import { describe, expect, it } from 'vitest'
import { canReuseStoredAiKey } from './stored-key'

describe('canReuseStoredAiKey', () => {
  it('reuses Azure keys only for the same normalized resource endpoint', () => {
    const stored = { provider: 'azure_ai' as const, base_url: 'https://demo.openai.azure.com' }
    expect(canReuseStoredAiKey(stored, 'azure_ai', 'https://demo.openai.azure.com/openai/v1/')).toBe(true)
    expect(canReuseStoredAiKey(stored, 'azure_ai', 'https://other.openai.azure.com')).toBe(false)
  })

  it('reuses Bedrock keys only in the same region and never across providers', () => {
    const stored = { provider: 'amazon_bedrock' as const, base_url: 'https://bedrock-runtime.us-east-1.amazonaws.com' }
    expect(canReuseStoredAiKey(stored, 'amazon_bedrock', stored.base_url + '/')).toBe(true)
    expect(canReuseStoredAiKey(stored, 'amazon_bedrock', 'https://bedrock-runtime.ap-south-1.amazonaws.com')).toBe(false)
    expect(canReuseStoredAiKey(stored, 'openrouter', null)).toBe(false)
    expect(canReuseStoredAiKey({ provider: 'openrouter', base_url: null }, 'openrouter', null)).toBe(true)
  })
  it('reuses the key for the same hosted provider', () => {
    expect(canReuseStoredAiKey({ provider: 'openai', base_url: null }, 'openai', null)).toBe(true)
    expect(canReuseStoredAiKey({ provider: 'anthropic', base_url: null }, 'anthropic', null)).toBe(true)
  })

  it('refuses when there is no stored config', () => {
    expect(canReuseStoredAiKey(null, 'openai', null)).toBe(false)
    expect(canReuseStoredAiKey(undefined, 'openai', null)).toBe(false)
  })

  it('refuses when the provider changes', () => {
    expect(canReuseStoredAiKey({ provider: 'openai', base_url: null }, 'anthropic', null)).toBe(false)
    expect(
      canReuseStoredAiKey({ provider: 'openai', base_url: null }, 'openai_compatible', 'https://8.8.8.8/v1'),
    ).toBe(false)
  })

  it('reuses the key for the same compatible endpoint, ignoring trailing slashes and the completions suffix', () => {
    const stored = { provider: 'openai_compatible' as const, base_url: 'https://8.8.8.8/v1' }
    expect(canReuseStoredAiKey(stored, 'openai_compatible', 'https://8.8.8.8/v1')).toBe(true)
    expect(canReuseStoredAiKey(stored, 'openai_compatible', 'https://8.8.8.8/v1/')).toBe(true)
    expect(canReuseStoredAiKey(stored, 'openai_compatible', 'https://8.8.8.8/v1/chat/completions')).toBe(true)
  })

  it('refuses when the compatible endpoint moves to another host or path', () => {
    const stored = { provider: 'openai_compatible' as const, base_url: 'https://8.8.8.8/v1' }
    expect(canReuseStoredAiKey(stored, 'openai_compatible', 'https://1.1.1.1/v1')).toBe(false)
    expect(canReuseStoredAiKey(stored, 'openai_compatible', 'https://8.8.8.8/v2')).toBe(false)
  })

  it('refuses when either endpoint is missing or invalid', () => {
    expect(
      canReuseStoredAiKey({ provider: 'openai_compatible', base_url: null }, 'openai_compatible', 'https://8.8.8.8/v1'),
    ).toBe(false)
    expect(
      canReuseStoredAiKey({ provider: 'openai_compatible', base_url: 'not a url' }, 'openai_compatible', 'not a url'),
    ).toBe(false)
  })
})
