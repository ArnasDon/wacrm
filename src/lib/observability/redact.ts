import { createHash } from 'node:crypto'

// What may leave the process in a log line: enough to find a failure, never
// a customer's number or words.

const WAMID = /wamid\.[A-Za-z0-9+/=_-]+/g
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/**
 * Stable reference for a WhatsApp message id. The id itself encodes the
 * customer's number, so logs carry the first 16 hex digits of its SHA-256.
 * From a known id: `printf %s "$WAMID" | shasum -a 256 | cut -c1-16`, or in SQL
 * `left(encode(sha256(convert_to(message_id, 'UTF8')), 'hex'), 16)`.
 */
export function wamidRef(wamid: string): string {
  return createHash('sha256').update(wamid).digest('hex').slice(0, 16)
}

/** Leaves the last two digits of anything shaped like a phone number. */
export function maskPhones(text: string): string {
  return text.replace(/(?<![\w-])\+?\d(?:[ .-]?\d){7,}(?![\w-])/g, (phone) => `***${phone.slice(-2)}`)
}

/** Free text made safe to log: message ids become references, numbers are masked. */
export function redactText(text: string): string {
  if (UUID.test(text)) return text
  return maskPhones(text.replace(WAMID, (wamid) => `wamid#${wamidRef(wamid)}`))
}

/**
 * The loggable part of an error. PostgREST puts the rejected row in
 * `details`, and a value Postgres cannot read in `message`.
 */
export function describeError(error: unknown): Record<string, string> {
  if (!error || typeof error !== 'object') return { message: redactText(String(error)) }
  const { code, message, name, stack } = error as Record<string, unknown>
  const at = typeof stack === 'string' ? /^\s*at .+$/m.exec(stack)?.[0].trim() : undefined
  return {
    ...(typeof name === 'string' && name ? { name } : {}),
    ...(code != null ? { code: String(code) } : {}),
    // Class 22 (invalid data) quotes the value itself.
    ...(typeof message === 'string' && !/^22/.test(String(code ?? ''))
      ? { message: redactText(message) }
      : {}),
    ...(at ? { at } : {}),
  }
}

/** `/inbox/<id>` → `/inbox/:id`, so paths can be grouped and name no one. */
export function normalizePath(pathname: string): string {
  return redactText(
    pathname
      .split('/')
      .map((part) => (/\d/.test(part) && part.length >= 8 ? ':id' : part))
      .join('/')
      .slice(0, 200)
  )
}
