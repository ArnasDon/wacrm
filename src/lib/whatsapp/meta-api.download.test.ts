import { afterEach, describe, expect, it, vi } from 'vitest'

import { downloadMedia, getMediaUrl, MediaTooLargeError, openMediaStream } from './meta-api'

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

function chunkedBody(chunks: string[], onCancel: () => void = () => {}) {
  const encoder = new TextEncoder()
  let index = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close()
        return
      }
      controller.enqueue(encoder.encode(chunks[index]))
      index += 1
    },
    cancel: onCancel,
  })
}

describe('openMediaStream', () => {
  it('streams from a Meta CDN host with the bearer token and no redirect following', async () => {
    const fetchMock = stubFetch([
      new Response('abc', {
        status: 200,
        headers: { 'content-type': 'image/jpeg', 'content-length': '3' },
      }),
    ])

    const media = await openMediaStream({ downloadUrl: CDN, accessToken: TOKEN })

    expect(media.contentType).toBe('image/jpeg')
    expect(media.contentLength).toBe(3)
    expect(await new Response(media.stream).text()).toBe('abc')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit]
    expect(url.hostname).toBe('lookaside.fbsbx.com')
    expect(init.redirect).toBe('manual')
    expect(init.headers).toEqual({ Authorization: `Bearer ${TOKEN}` })
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('never sends the token to a host outside Meta', async () => {
    const fetchMock = stubFetch([])

    await expect(
      openMediaStream({ downloadUrl: 'https://attacker.test/collect', accessToken: TOKEN }),
    ).rejects.toThrow(/not a Meta media host/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('re-checks the host on every redirect', async () => {
    const fetchMock = stubFetch([
      new Response(null, { status: 302, headers: { location: 'https://scontent.xx.fbcdn.net/v/1' } }),
      new Response(null, { status: 302, headers: { location: 'https://attacker.test/collect' } }),
    ])

    await expect(openMediaStream({ downloadUrl: CDN, accessToken: TOKEN })).rejects.toThrow(
      /not a Meta media host/,
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('stops after too many redirects', async () => {
    const hop = () =>
      new Response(null, { status: 302, headers: { location: 'https://lookaside.fbsbx.com/next' } })
    const fetchMock = stubFetch([hop(), hop(), hop(), hop()])

    await expect(openMediaStream({ downloadUrl: CDN, accessToken: TOKEN })).rejects.toThrow(
      /redirect/,
    )
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('rejects a non-2xx response before streaming', async () => {
    stubFetch([new Response('nope', { status: 404 })])

    await expect(openMediaStream({ downloadUrl: CDN, accessToken: TOKEN })).rejects.toThrow(
      /Media download failed: 404/,
    )
  })

  it('rejects a declared content-length over the cap without reading the body', async () => {
    let cancelled = false
    stubFetch([
      new Response(chunkedBody(['0123456789'], () => { cancelled = true }), {
        status: 200,
        headers: { 'content-length': '999' },
      }),
    ])

    await expect(
      openMediaStream({ downloadUrl: CDN, accessToken: TOKEN, maxBytes: 100 }),
    ).rejects.toBeInstanceOf(MediaTooLargeError)
    expect(cancelled).toBe(true)
  })

  it('errors the stream once the bytes pass the cap and cancels the upstream body', async () => {
    let cancelled = false
    stubFetch([
      new Response(chunkedBody(['0123', '4567', '89'], () => { cancelled = true }), {
        status: 200,
      }),
    ])

    const media = await openMediaStream({ downloadUrl: CDN, accessToken: TOKEN, maxBytes: 5 })
    expect(media.contentLength).toBeNull()

    const reader = media.stream.getReader()
    const first = await reader.read()
    expect(new TextDecoder().decode(first.value)).toBe('0123')
    await expect(reader.read()).rejects.toBeInstanceOf(MediaTooLargeError)
    expect(cancelled).toBe(true)
  })

  it('passes a body exactly at the cap', async () => {
    stubFetch([new Response(chunkedBody(['01', '234']), { status: 200 })])

    const media = await openMediaStream({ downloadUrl: CDN, accessToken: TOKEN, maxBytes: 5 })

    expect(await new Response(media.stream).text()).toBe('01234')
  })

  it('drops the length when the body is content-encoded', async () => {
    stubFetch([
      new Response('abc', {
        status: 200,
        headers: { 'content-length': '2', 'content-encoding': 'gzip' },
      }),
    ])

    const media = await openMediaStream({ downloadUrl: CDN, accessToken: TOKEN })

    expect(media.contentLength).toBeNull()
  })

  it('defaults the content type when Meta sends none', async () => {
    stubFetch([new Response(new Uint8Array([1, 2]), { status: 200 })])

    const media = await openMediaStream({ downloadUrl: CDN, accessToken: TOKEN })

    expect(media.contentType).toBe('application/octet-stream')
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
