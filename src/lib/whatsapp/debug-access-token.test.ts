import { afterEach, describe, expect, it, vi } from 'vitest'
import { debugAccessToken, MetaApiError } from './meta-api'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('debugAccessToken', () => {
  it('asks the fixed Graph host with the app token in a header, never in the URL', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        data: {
          app_id: '123',
          is_valid: true,
          expires_at: 0,
          scopes: ['whatsapp_business_messaging', 'whatsapp_business_management', 42],
        },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const info = await debugAccessToken({ inputToken: 'user-token', appId: '123', appSecret: 'app-secret' })

    expect(info).toEqual({
      isValid: true,
      appId: '123',
      expiresAtSeconds: 0,
      scopes: ['whatsapp_business_messaging', 'whatsapp_business_management'],
    })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url.startsWith('https://graph.facebook.com/')).toBe(true)
    expect(url).toContain('/debug_token?input_token=user-token')
    expect(url).not.toContain('app-secret')
    expect(init.headers).toEqual({ Authorization: 'Bearer 123|app-secret' })
  })

  it('reads a missing or odd payload as an invalid token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ data: { is_valid: 'yes', scopes: 'x' } })))

    const info = await debugAccessToken({ inputToken: 't', appId: '1', appSecret: 's' })

    expect(info).toEqual({ isValid: false, appId: null, expiresAtSeconds: null, scopes: [] })
  })

  it('throws a MetaApiError with the envelope when Meta rejects the app token', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ error: { message: 'Error validating application', code: 101, fbtrace_id: 'trace' } }, 400),
      ),
    )

    const failure = debugAccessToken({ inputToken: 't', appId: '1', appSecret: 's' })

    await expect(failure).rejects.toBeInstanceOf(MetaApiError)
    await expect(failure).rejects.toMatchObject({ code: 101, fbtraceId: 'trace', httpStatus: 400 })
  })
})
