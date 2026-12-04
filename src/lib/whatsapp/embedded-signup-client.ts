/**
 * Browser-side helpers for Meta Embedded Signup. Pure and client-safe (no
 * Node imports), so the settings component and its tests share them.
 *
 * Meta returns two things, in no guaranteed order:
 *   * a `message` event from facebook.com with type WA_EMBEDDED_SIGNUP:
 *     the session info (FINISH*), the step the user abandoned (CANCEL) or
 *     an error they reported (ERROR);
 *   * the FB.login callback carrying a one-time `code` (5-minute TTL),
 *     only when the user clicked Finish.
 * The page posts to the server once it holds both.
 */

export interface SignupSessionInfo {
  wabaId: string;
  phoneNumberId: string;
  businessId: string | null;
  event: string;
}

export type SignupMessage =
  | { kind: 'finish'; info: SignupSessionInfo }
  | { kind: 'cancel'; step: string | null }
  | {
      kind: 'error';
      message: string | null;
      code: string | null;
      sessionId: string | null;
    };

/** True for https origins on facebook.com or one of its subdomains. */
export function isFacebookOrigin(origin: string): boolean {
  try {
    const { protocol, hostname } = new URL(origin);
    return (
      protocol === 'https:' &&
      (hostname === 'facebook.com' || hostname.endsWith('.facebook.com'))
    );
  } catch {
    return false;
  }
}

function str(v: unknown): string | null {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}

/**
 * Read a window `message` event. Returns null for anything that isn't a
 * WA_EMBEDDED_SIGNUP message from Facebook (other SDK chatter included).
 */
export function parseSignupMessage(
  origin: string,
  raw: unknown
): SignupMessage | null {
  if (!isFacebookOrigin(origin)) return null;
  let data: unknown = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (typeof data !== 'object' || data === null) return null;
  const msg = data as {
    type?: unknown;
    event?: unknown;
    data?: Record<string, unknown>;
  };
  if (msg.type !== 'WA_EMBEDDED_SIGNUP') return null;
  const event = typeof msg.event === 'string' ? msg.event : '';
  const payload = msg.data ?? {};

  if (event.startsWith('FINISH')) {
    const wabaId = str(payload.waba_id);
    const phoneNumberId = str(payload.phone_number_id);
    if (!wabaId || !phoneNumberId) {
      return {
        kind: 'error',
        message: 'Meta did not return a WhatsApp account and phone number.',
        code: null,
        sessionId: null,
      };
    }
    return {
      kind: 'finish',
      info: {
        wabaId,
        phoneNumberId,
        businessId: str(payload.business_id),
        event,
      },
    };
  }
  if (event === 'CANCEL') {
    // An error reported from the flow can also arrive as CANCEL with an
    // error_message instead of current_step.
    if (payload.error_message) {
      return {
        kind: 'error',
        message: str(payload.error_message),
        code: str(payload.error_id ?? payload.error_code),
        sessionId: str(payload.session_id),
      };
    }
    return { kind: 'cancel', step: str(payload.current_step) };
  }
  if (event === 'ERROR') {
    return {
      kind: 'error',
      message: str(payload.error_message),
      code: str(payload.error_code ?? payload.error_id),
      sessionId: str(payload.session_id),
    };
  }
  return null;
}

/** The JSON body POST /api/whatsapp/embedded-signup expects. */
export function buildSignupRequest(code: string, info: SignupSessionInfo) {
  return {
    code,
    waba_id: info.wabaId,
    phone_number_id: info.phoneNumberId,
    business_id: info.businessId,
    event: info.event,
  };
}
