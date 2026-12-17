/**
 * What an error may leave in the server logs: enough to find the failure,
 * never a customer's number or words. PostgREST puts the rejected row in
 * `details`, and a value Postgres cannot read in `message`.
 */
export function describeError(error: unknown): Record<string, string> {
  if (!error || typeof error !== 'object') return { message: maskPhones(String(error)) }
  const { code, message, name, stack } = error as Record<string, unknown>
  const at = typeof stack === 'string' ? /^\s*at .+$/m.exec(stack)?.[0].trim() : undefined
  return {
    ...(typeof name === 'string' && name ? { name } : {}),
    ...(code != null ? { code: String(code) } : {}),
    // Class 22 (invalid data) quotes the value itself.
    ...(typeof message === 'string' && !/^22/.test(String(code ?? ''))
      ? { message: maskPhones(message) }
      : {}),
    ...(at ? { at } : {}),
  }
}

/** Leaves the last two digits of anything shaped like a phone number. */
export function maskPhones(text: string): string {
  return text.replace(/(?<![\w-])\+?\d(?:[ .-]?\d){7,}(?![\w-])/g, (phone) => `***${phone.slice(-2)}`)
}
