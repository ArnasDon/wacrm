import { afterEach, describe, expect, it, vi } from 'vitest'

import { downloadMedia, getMediaUrl, MediaTooLargeError } from './meta-api'

const TOKEN = 'secret-token'
const CDN = 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1'

function stubFetch(responses: Response[]) {
  const fetchMock = vi.fn(async () => {
    const next = responses.shift()
    if (!next) throw new Error('unexpected fetch')
    return next
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('downloadMedia', () => {
  it('downloads from a Meta CDN host with the bearer token', async () => {
    const fetchMock = stubFetch([
      new Response('abc', { status: 200, headers: { 'content-type': 'image/jpeg' } }),
    ])

    const result = await downloadMedia({ downloadUrl: CDN, accessToken: TOKEN })

    expect(result.buffer.toString()).toBe('abc')
    expect(result.contentType).toBe('image/jpeg')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit]
    expect(url.hostname).toBe('lookaside.fbsbx.com')
    expect(init.redirect).toBe('manual')
    expect(init.headers).toEqual({ Authorization: `Bearer ${TOKEN}` })
  })

  it('never sends the token to a host outside Meta', async () => {
    const fetchMock = stubFetch([])

    await expect(
      downloadMedia({ downloadUrl: 'https://attacker.test/collect', accessToken: TOKEN }),
    ).rejects.toThrow(/not a Meta media host/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('follows a redirect only to another Meta host', async () => {
    const fetchMock = stubFetch([
      new Response(null, { status: 302, headers: { location: 'https://scontent.xx.fbcdn.net/v/1' } }),
      new Response('ok', { status: 200 }),
    ])

    const result = await downloadMedia({ downloadUrl: CDN, accessToken: TOKEN })

    expect(result.buffer.toString()).toBe('ok')
    expect((fetchMock.mock.calls[1] as unknown as [URL])[0].hostname).toBe('scontent.xx.fbcdn.net')
  })

  it('refuses a redirect that leaves Meta', async () => {
    const fetchMock = stubFetch([
      new Response(null, { status: 302, headers: { location: 'https://attacker.test/collect' } }),
    ])

    await expect(downloadMedia({ downloadUrl: CDN, accessToken: TOKEN })).rejects.toThrow(
      /not a Meta media host/,
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stops after too many redirects', async () => {
    const hop = () =>
      new Response(null, { status: 302, headers: { location: 'https://lookaside.fbsbx.com/next' } })
    stubFetch([hop(), hop(), hop(), hop()])

    await expect(downloadMedia({ downloadUrl: CDN, accessToken: TOKEN })).rejects.toThrow(
      /redirect/,
    )
  })

  it('rejects a body larger than the cap even without a content-length', async () => {
    stubFetch([new Response('0123456789', { status: 200 })])

    await expect(
      downloadMedia({ downloadUrl: CDN, accessToken: TOKEN, maxBytes: 5 }),
    ).rejects.toBeInstanceOf(MediaTooLargeError)
  })

  it('rejects a declared content-length over the cap before reading', async () => {
    stubFetch([new Response('0123456789', { status: 200, headers: { 'content-length': '999' } })])

    await expect(
      downloadMedia({ downloadUrl: CDN, accessToken: TOKEN, maxBytes: 100 }),
    ).rejects.toBeInstanceOf(MediaTooLargeError)
  })
})

describe('getMediaUrl', () => {
  it('rejects a non-numeric media id before calling the Graph API', async () => {
    const fetchMock = stubFetch([])

    await expect(getMediaUrl({ mediaId: 'me/accounts', accessToken: TOKEN })).rejects.toThrow(
      /Invalid Meta media id/,
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
