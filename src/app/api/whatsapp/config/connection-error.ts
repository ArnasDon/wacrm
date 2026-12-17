/** Por qué no se pudo guardar la conexión; la pantalla traduce cada código
 *  en `Settings.whatsapp.errors`. */
export const CONNECTION_ERRORS = [
  'missing_fields',
  'invalid_pin',
  'number_taken',
  'meta_token',
  'meta_number',
  'meta_unreachable',
  'meta_other',
  'encryption',
  'server',
] as const;

export type ConnectionError = (typeof CONNECTION_ERRORS)[number];

/**
 * Causa de un fallo al verificar el número con Meta.
 *
 * El código 190 de Meta es un token que no vale. El resto, o un error sin
 * código, se reconoce por el texto. Lo que no encaje es `meta_other`, que se
 * muestra con el mensaje original: mejor eso que atribuirle otra causa.
 */
export function metaConnectionError(err: unknown): ConnectionError {
  if (!(err instanceof Error)) return 'meta_other';
  if ((err as { code?: unknown }).code === 190) return 'meta_token';
  // `fetch` rechaza con TypeError si no hubo respuesta.
  if (err instanceof TypeError || ['TimeoutError', 'AbortError', 'MetaTimeoutError'].includes(err.name)) {
    return 'meta_unreachable';
  }
  const status = /^Meta API error: (\d{3})$/.exec(err.message)?.[1];
  if (status?.startsWith('5')) return 'meta_unreachable';
  if (status === '401' || /access token|oauth|session has/i.test(err.message)) return 'meta_token';
  if (status === '404' || /does not exist|unsupported get request/i.test(err.message)) return 'meta_number';
  return 'meta_other';
}
