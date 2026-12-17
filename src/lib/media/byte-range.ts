/** Part of a file, both ends included, as in `Content-Range`. */
export interface ByteRange {
  start: number
  end: number
}

/**
 * The part a `Range` header asks for, of a file of `total` bytes. `null`: send
 * the whole file, because the header is missing, malformed or asks for several
 * parts at once. `'unsatisfiable'`: it starts after the end (RFC 9110, 14).
 */
export function parseRange(header: string | null, total: number): ByteRange | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '')
  if (!match || (!match[1] && !match[2])) return null
  const [first, last] = [match[1], match[2]].map((part) => (part ? Number(part) : null))
  if (first === null) {
    if (!last || total === 0) return 'unsatisfiable'
    return { start: Math.max(0, total - last), end: total - 1 }
  }
  if (last !== null && last < first) return null
  if (first >= total) return 'unsatisfiable'
  return { start: first, end: Math.min(last ?? Infinity, total - 1) }
}
