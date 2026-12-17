// UX-010: los errores se explican en el idioma de la persona y nunca con el
// texto que devuelve la base de datos, el proveedor de acceso o el servidor.
// Cada función devuelve una clave de `Ui.errors`; el componente la traduce.

export type ErrorKey =
  | 'network' | 'unauthorized' | 'forbidden' | 'notFound' | 'invalid' | 'conflict'
  | 'tooMany' | 'server' | 'unknown'
  | 'invalidCredentials' | 'emailNotConfirmed' | 'userExists' | 'weakPassword'
  | 'samePassword' | 'linkExpired' | 'codeInvalid' | 'signupClosed' | 'reauthRequired'
  | 'personalData' | 'keyUnreadable' | 'handoffRequired' | 'emptyResponse' | 'noMessages';

/** Por estado HTTP: lo único fiable de una respuesta de nuestras rutas. */
export function statusErrorKey(status: number | null | undefined): ErrorKey {
  if (status == null) return 'network';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'notFound';
  if (status === 409) return 'conflict';
  if (status === 429) return 'tooMany';
  if (status >= 500) return 'server';
  if (status >= 400) return 'invalid';
  return 'unknown';
}

/** Respuestas de nuestras rutas que dicen más con su código que con su estado. */
const BY_ROUTE_CODE: Record<string, ErrorKey> = {
  personal_data: 'personalData',
  key_unreadable: 'keyUnreadable',
  key_decrypt_failed: 'keyUnreadable',
  no_messages: 'noMessages',
  handoff_required: 'handoffRequired',
  empty_response: 'emptyResponse',
};

/** Lo que dijo el proveedor de IA: claves de `AiCommercial.status.errors`. */
export type AiErrorKey = 'invalid_key' | 'rate_limited' | 'timeout' | 'provider_error' | 'network_error';
const AI_CODES: readonly string[] = ['invalid_key', 'rate_limited', 'timeout', 'provider_error', 'network_error'] satisfies AiErrorKey[];

/** Por código si lo conocemos; si no, por estado. Nunca con `error`. */
export function routeErrorKey(
  status: number | null | undefined,
  code?: unknown,
): { ai: AiErrorKey } | { key: ErrorKey } {
  if (typeof code === 'string') {
    if (AI_CODES.includes(code)) return { ai: code as AiErrorKey };
    if (BY_ROUTE_CODE[code]) return { key: BY_ROUTE_CODE[code] };
  }
  return { key: statusErrorKey(status) };
}

interface AuthLike {
  name?: string | null;
  code?: string | null;
  status?: number | null;
  message?: string | null;
}

const BY_CODE: Record<string, ErrorKey> = {
  invalid_credentials: 'invalidCredentials',
  email_not_confirmed: 'emailNotConfirmed',
  user_already_exists: 'userExists',
  email_exists: 'userExists',
  weak_password: 'weakPassword',
  same_password: 'samePassword',
  otp_expired: 'linkExpired',
  flow_state_expired: 'linkExpired',
  flow_state_not_found: 'linkExpired',
  mfa_verification_failed: 'codeInvalid',
  mfa_challenge_expired: 'codeInvalid',
  signup_disabled: 'signupClosed',
  email_provider_disabled: 'signupClosed',
  reauthentication_needed: 'reauthRequired',
  over_request_rate_limit: 'tooMany',
  over_email_send_rate_limit: 'tooMany',
  session_not_found: 'unauthorized',
  session_expired: 'unauthorized',
};

// Versiones anteriores del proveedor solo mandaban el texto.
const BY_TEXT: [RegExp, ErrorKey][] = [
  [/invalid login credentials/i, 'invalidCredentials'],
  [/email not confirmed/i, 'emailNotConfirmed'],
  [/already (been )?registered|already exists/i, 'userExists'],
  [/should be different|same as the old/i, 'samePassword'],
  [/password.*(weak|short|at least|characters)/i, 'weakPassword'],
  [/expired|invalid.*(token|link)|token.*invalid/i, 'linkExpired'],
  [/rate limit|too many|security purposes/i, 'tooMany'],
  [/signups? not allowed|signup.*disabled/i, 'signupClosed'],
  [/invalid.*(code|totp)|code.*invalid/i, 'codeInvalid'],
];

/** Un error del proveedor de acceso (Supabase Auth), sin enseñar su texto. */
export function authErrorKey(error: AuthLike | null | undefined): ErrorKey {
  if (!error) return 'unknown';
  // El proveedor no llegó a contestar: la red, no la persona.
  if (error.status === 0 || error.name === 'AuthRetryableFetchError') return 'network';
  if (error.code && BY_CODE[error.code]) return BY_CODE[error.code];
  const known = BY_TEXT.find(([pattern]) => pattern.test(error.message ?? ''));
  if (known) return known[1];
  return error.status ? statusErrorKey(error.status) : 'unknown';
}

/** Un fallo al llamar a `fetch`: sin respuesta, es la red. */
export function fetchErrorKey(response: { status: number } | null | undefined): ErrorKey {
  return statusErrorKey(response?.status);
}

/** Un error de PostgREST o de Storage (códigos de Postgres), sin su texto. */
export function dbErrorKey(error: { code?: string | null; statusCode?: string | number | null; status?: number | null } | null | undefined): ErrorKey {
  if (!error) return 'unknown';
  const code = error.code ?? '';
  if (code === '42501') return 'forbidden';
  if (code === '23505') return 'conflict';
  if (code.startsWith('22') || code.startsWith('23')) return 'invalid';
  if (code === 'PGRST301' || code === 'PGRST303') return 'unauthorized';
  const status = Number(error.statusCode ?? error.status);
  return status ? statusErrorKey(status) : 'unknown';
}
