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
 * `verifyPhoneNumber` solo conserva el texto de Meta, no su código, así que
 * se reconoce por el texto. Lo que no encaje es `meta_other`, que se muestra
 * con el mensaje original: mejor eso que atribuirle una causa equivocada.
 */
export function metaConnectionError(err: unknown): ConnectionError {
  if (!(err instanceof Error)) return 'meta_other';
  // `fetch` rechaza con TypeError si no hubo respuesta.
  if (err instanceof TypeError || err.name === 'TimeoutError' || err.name === 'AbortError') {
    return 'meta_unreachable';
  }
  const status = /^Meta API error: (\d{3})$/.exec(err.message)?.[1];
  if (status?.startsWith('5')) return 'meta_unreachable';
  if (status === '401' || /access token|oauth|session has/i.test(err.message)) return 'meta_token';
  if (status === '404' || /does not exist|unsupported get request/i.test(err.message)) return 'meta_number';
  return 'meta_other';
}
