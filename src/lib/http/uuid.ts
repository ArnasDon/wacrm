const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Un id con forma de uuid; lo demás no llega a la consulta. */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value)
}
