import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  NVIDIA_NIM_BASE_URL,
  buildChatCompletionsUrl,
  isNvidiaBaseUrl,
  normalizeOpenAiBaseUrl,
} from './base-url'
import { validateOpenAiBaseUrl } from './validate-base-url'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('normalizeOpenAiBaseUrl & buildChatCompletionsUrl', () => {
  it('strips trailing slashes and /chat/completions suffix', () => {
    expect(normalizeOpenAiBaseUrl('https://integrate.api.nvidia.com/v1/')).toBe(
      NVIDIA_NIM_BASE_URL,
    )
    expect(
      normalizeOpenAiBaseUrl('https://integrate.api.nvidia.com/v1/chat/completions'),
    ).toBe(NVIDIA_NIM_BASE_URL)
    expect(
      buildChatCompletionsUrl('https://integrate.api.nvidia.com/v1/chat/completions/'),
    ).toBe('https://integrate.api.nvidia.com/v1/chat/completions')
  })

  it('recognizes NVIDIA NIM base URLs', () => {
    expect(isNvidiaBaseUrl('https://integrate.api.nvidia.com/v1')).toBe(true)
    expect(isNvidiaBaseUrl('https://integrate.api.nvidia.com/v1/')).toBe(true)
    expect(isNvidiaBaseUrl('https://api.groq.com/openai/v1')).toBe(false)
    expect(isNvidiaBaseUrl(null)).toBe(false)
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
