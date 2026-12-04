/**
 * Pure helpers for Meta Embedded Signup (Tech Provider onboarding).
 * No I/O except `generateRegistrationPin` (crypto) and the env readers.
 *
 * Flow: the browser opens Meta's popup, receives a one-time `code` plus a
 * WA_EMBEDDED_SIGNUP session-info message ({ waba_id, phone_number_id,
 * business_id, event }), and posts both to POST /api/whatsapp/embedded-signup.
 * See docs/plans/embedded-signup.md.
 */

import { randomInt } from 'node:crypto';
import { isNumericMetaId } from '@/lib/whatsapp/waba-pairing';
import { parseAppSecrets } from '@/lib/whatsapp/webhook-signature';
import type { BusinessTokenInfo } from '@/lib/whatsapp/meta-api';

/**
 * Session-info events that mean the customer finished the flow.
 * `FINISH` is a Cloud API number; the WhatsApp Business app event is a
 * "coexistence" number that stays on the phone app and is not registered.
 */
export const EMBEDDED_FINISH_EVENTS = [
  'FINISH',
  'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
] as const;
export type EmbeddedFinishEvent = (typeof EMBEDDED_FINISH_EVENTS)[number];

export interface EmbeddedSignupRequest {
  code: string;
  wabaId: string;
  phoneNumberId: string;
  businessId: string | null;
  event: EmbeddedFinishEvent;
}

export type ParseResult =
  | { ok: true; value: EmbeddedSignupRequest }
  | {
      ok: false;
      field: 'code' | 'waba_id' | 'phone_number_id' | 'business_id' | 'event';
    };

/** Validate the JSON body the settings page posts after the popup closes. */
export function parseEmbeddedSignupRequest(body: unknown): ParseResult {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<
    string,
    unknown
  >;
  const code = typeof b.code === 'string' ? b.code.trim() : '';
  // Meta's codes are a few hundred URL-safe characters; cap the length so
  // a junk body never reaches the Graph API.
  if (!code || code.length > 4096 || !/^[\w\-.~]+$/.test(code))
    return { ok: false, field: 'code' };
  const wabaId = typeof b.waba_id === 'string' ? b.waba_id.trim() : '';
  if (!isNumericMetaId(wabaId)) return { ok: false, field: 'waba_id' };
  const phoneNumberId =
    typeof b.phone_number_id === 'string' ? b.phone_number_id.trim() : '';
  if (!isNumericMetaId(phoneNumberId))
    return { ok: false, field: 'phone_number_id' };
  let businessId: string | null = null;
  if (
    b.business_id !== undefined &&
    b.business_id !== null &&
    b.business_id !== ''
  ) {
    if (
      typeof b.business_id !== 'string' ||
      !isNumericMetaId(b.business_id.trim())
    ) {
      return { ok: false, field: 'business_id' };
    }
    businessId = b.business_id.trim();
  }
  const event = b.event;
  if (!(EMBEDDED_FINISH_EVENTS as readonly unknown[]).includes(event)) {
    return { ok: false, field: 'event' };
  }
  return {
    ok: true,
    value: {
      code,
      wabaId,
      phoneNumberId,
      businessId,
      event: event as EmbeddedFinishEvent,
    },
  };
}

/**
 * True when the business token was granted `whatsapp_business_management`
 * on this WABA. A granular scope without `target_ids` covers every object
 * of that type, so it counts as a grant.
 */
export function tokenGrantsWaba(
  info: BusinessTokenInfo,
  wabaId: string
): boolean {
  const scope = info.granularScopes.find(
    (s) => s.scope === 'whatsapp_business_management'
  );
  if (!scope) return false;
  if (!Array.isArray(scope.target_ids)) return true;
  return scope.target_ids.map(String).includes(wabaId);
}

/** /debug_token `expires_at` (unix seconds, 0 = never) to an ISO string or null. */
export function tokenExpiryIso(expiresAt: number | null): string | null {
  if (!expiresAt || expiresAt <= 0) return null;
  return new Date(expiresAt * 1000).toISOString();
}

/**
 * A fresh two-step verification PIN for POST /register. Embedded Signup
 * leaves setting the PIN to the partner; it is stored encrypted so the
 * number can be re-registered later.
 */
export function generateRegistrationPin(): string {
  return String(randomInt(100000, 1000000));
}

export interface EmbeddedSignupServerConfig {
  appId: string;
  appSecret: string;
}

/**
 * The app credentials the code exchange needs, or null when this server
 * isn't set up for Embedded Signup. With several secrets in
 * META_APP_SECRET (docs/multi-waba.md) the first one belongs to the app
 * named in META_APP_ID.
 */
export function embeddedSignupServerConfig(
  env: Record<string, string | undefined> = process.env
): EmbeddedSignupServerConfig | null {
  const appId = (env.META_APP_ID ?? '').trim();
  const appSecret = parseAppSecrets(env.META_APP_SECRET)[0];
  if (!appId || !appSecret) return null;
  return { appId, appSecret };
}
