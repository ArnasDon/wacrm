export const DEFAULT_NEXT_PATH = '/dashboard';
export const LOGIN_PATH = '/login';

export type CallbackFailure = 'link_expired' | 'link_invalid';

const MAX_NEXT_LENGTH = 2048;

export function safeNextPath(
  raw: string | null | undefined,
  fallback: string = DEFAULT_NEXT_PATH,
): string {
  if (typeof raw !== 'string') return fallback;
  const value = raw.trim();
  if (value.length === 0 || value.length > MAX_NEXT_LENGTH) return fallback;
  if (!value.startsWith('/')) return fallback;
  if (value.length > 1 && (value[1] === '/' || value[1] === '\\')) {
    return fallback;
  }
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return fallback;
  }
  return value;
}

export function parseAuthError(params: URLSearchParams): CallbackFailure | null {
  const errorCode = params.get('error_code');
  const error = params.get('error');
  if (!errorCode && !error) return null;
  return errorCode === 'otp_expired' ? 'link_expired' : 'link_invalid';
}

export function loginFailurePath(reason: CallbackFailure): string {
  return `${LOGIN_PATH}?error=${reason}`;
}

export function relativeRedirect(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: {
      Location: location,
      'Cache-Control': 'no-store',
    },
  });
}
