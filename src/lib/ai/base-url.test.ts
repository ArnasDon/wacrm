import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  NVIDIA_NIM_BASE_URL,
  buildChatCompletionsUrl,
  buildEmbeddingsUrl,
  canReuseChatCredentials,
  isNvidiaBaseUrl,
  normalizeOpenAiBaseUrl,
} from './base-url'
import { validateOpenAiBaseUrl } from './validate-base-url'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('normalizeOpenAiBaseUrl & URL builders', () => {
  it('strips trailing slashes, /chat/completions, and /embeddings suffixes', () => {
    expect(normalizeOpenAiBaseUrl('https://integrate.api.nvidia.com/v1/')).toBe(
      NVIDIA_NIM_BASE_URL,
    )
    expect(
      normalizeOpenAiBaseUrl('https://integrate.api.nvidia.com/v1/chat/completions'),
    ).toBe(NVIDIA_NIM_BASE_URL)
    expect(
      normalizeOpenAiBaseUrl('https://integrate.api.nvidia.com/v1/embeddings/'),
    ).toBe(NVIDIA_NIM_BASE_URL)
    expect(
      buildChatCompletionsUrl('https://integrate.api.nvidia.com/v1/chat/completions/'),
    ).toBe('https://integrate.api.nvidia.com/v1/chat/completions')
    expect(
      buildEmbeddingsUrl('https://integrate.api.nvidia.com/v1/embeddings/'),
    ).toBe('https://integrate.api.nvidia.com/v1/embeddings')
  })

  it('recognizes NVIDIA NIM base URLs', () => {
    expect(isNvidiaBaseUrl('https://integrate.api.nvidia.com/v1')).toBe(true)
    expect(isNvidiaBaseUrl('https://integrate.api.nvidia.com/v1/')).toBe(true)
    expect(isNvidiaBaseUrl('https://api.groq.com/openai/v1')).toBe(false)
    expect(isNvidiaBaseUrl(null)).toBe(false)
  })
})

describe('canReuseChatCredentials', () => {
  it('disallows reuse for Anthropic', () => {
    expect(
      canReuseChatCredentials({
        chatProvider: 'anthropic',
        chatBaseUrl: null,
        embeddingsProvider: 'openai',
        embeddingsBaseUrl: null,
      }),
    ).toBe(false)
  })

  it('allows OpenAI chat key reuse only for OpenAI embeddings', () => {
    expect(
      canReuseChatCredentials({
        chatProvider: 'openai',
        chatBaseUrl: null,
        embeddingsProvider: 'openai',
        embeddingsBaseUrl: null,
      }),
    ).toBe(true)
    expect(
      canReuseChatCredentials({
        chatProvider: 'openai',
        chatBaseUrl: null,
        embeddingsProvider: 'nvidia',
        embeddingsBaseUrl: null,
      }),
    ).toBe(false)
  })

  it('allows NVIDIA / OpenAI-compatible reuse only when base URLs match', () => {
    expect(
      canReuseChatCredentials({
        chatProvider: 'openai_compatible',
        chatBaseUrl: 'https://integrate.api.nvidia.com/v1/',
        embeddingsProvider: 'nvidia',
        embeddingsBaseUrl: null,
      }),
    ).toBe(true)
    expect(
      canReuseChatCredentials({
        chatProvider: 'openai_compatible',
        chatBaseUrl: 'https://api.example.com/v1',
        embeddingsProvider: 'openai_compatible',
        embeddingsBaseUrl: 'https://api.example.com/v1/',
      }),
    ).toBe(true)
    expect(
      canReuseChatCredentials({
        chatProvider: 'openai_compatible',
        chatBaseUrl: 'https://api.example.com/v1',
        embeddingsProvider: 'openai_compatible',
        embeddingsBaseUrl: 'https://other.example.com/v1',
      }),
    ).toBe(false)
  })
})

describe('validateOpenAiBaseUrl', () => {
  it('rejects empty, malformed, credentialed, or non-https URLs', async () => {
    expect(await validateOpenAiBaseUrl('')).toMatchObject({ ok: false })
    expect(await validateOpenAiBaseUrl('not a url')).toMatchObject({ ok: false })
    expect(
      await validateOpenAiBaseUrl('https://user:pass@api.example.com/v1'),
    ).toMatchObject({ ok: false })
    expect(
      await validateOpenAiBaseUrl('http://api.example.com/v1'),
    ).toMatchObject({ ok: false })
  })

  it('blocks private/loopback/metadata hosts by default (SSRF protection)', async () => {
    expect(await validateOpenAiBaseUrl('https://127.0.0.1/v1')).toMatchObject({
      ok: false,
    })
    expect(await validateOpenAiBaseUrl('https://localhost/v1')).toMatchObject({
      ok: false,
    })
    expect(
      await validateOpenAiBaseUrl('https://169.254.169.254/v1'),
    ).toMatchObject({ ok: false })
  })

  it('allows http and private hosts when AI_ALLOW_PRIVATE_BASE_URL=true', async () => {
    vi.stubEnv('AI_ALLOW_PRIVATE_BASE_URL', 'true')
    expect(await validateOpenAiBaseUrl('http://localhost:11434/v1/')).toEqual({
      ok: true,
      url: 'http://localhost:11434/v1',
    })
  })

  it('accepts a valid public HTTPS OpenAI-compatible base URL', async () => {
    expect(await validateOpenAiBaseUrl('https://8.8.8.8/v1/')).toEqual({
      ok: true,
      url: 'https://8.8.8.8/v1',
    })
  })
})
