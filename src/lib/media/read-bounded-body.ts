export class ResponseBodyTooLargeError extends Error {
  constructor(readonly observedBytes: number) {
    super('Response exceeded the allowed size')
  }
}

/** Enforce the limit on decoded bytes even if the sender omits or misstates Content-Length. */
export async function readBoundedBody(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const body = response.body
  if (!body) return new Uint8Array(0)

  const contentLength = response.headers.get('content-length')
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > maxBytes) {
    // Use the observed stream size for encoded responses: encoded size
    // and decoded size need not match.
    const encoding = response.headers.get('content-encoding')
    if (!encoding || encoding.toLowerCase() === 'identity') {
      await body.cancel().catch(() => {})
      throw new ResponseBodyTooLargeError(Number(contentLength))
    }
  }

  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new ResponseBodyTooLargeError(total)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const result = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}
