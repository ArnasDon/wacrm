import { describe, expect, it, vi } from 'vitest'
import { readBoundedBody, ResponseBodyTooLargeError } from './read-bounded-body'

describe('readBoundedBody', () => {
  it('returns the exact bytes when the response is at the limit', async () => {
    const response = new Response(Uint8Array.of(1, 2, 3))
    await expect(readBoundedBody(response, 3)).resolves.toEqual(Uint8Array.of(1, 2, 3))
  })

  it('cancels a stream as soon as the measured size exceeds the limit', async () => {
    const cancel = vi.fn()
    const response = new Response(new ReadableStream({
      pull(controller) { controller.enqueue(Uint8Array.of(1, 2)) },
      cancel,
    }), { headers: { 'content-length': '2' } })
    await expect(readBoundedBody(response, 3)).rejects.toMatchObject({ observedBytes: 4 })
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('cancels early when an unencoded response declares an excessive size', async () => {
    const cancel = vi.fn()
    const response = new Response(new ReadableStream({ cancel }), {
      headers: { 'content-length': '4' },
    })
    await expect(readBoundedBody(response, 3)).rejects.toBeInstanceOf(ResponseBodyTooLargeError)
    expect(cancel).toHaveBeenCalledOnce()
  })
})
