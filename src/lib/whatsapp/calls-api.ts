/**
 * Meta WhatsApp Calling API helpers.
 *
 * Uses Graph API v23.0 for call signaling actions (pre_accept, accept,
 * reject, terminate, and getCallSettings).
 */

import { decrypt } from '@/lib/whatsapp/encryption';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { metaFetch } from './meta-api-request';
import { isWhatsAppUserId, recipientFields } from './recipient';

export const META_CALLS_API_VERSION = 'v23.0';
const META_CALLS_API_BASE = `https://graph.facebook.com/${META_CALLS_API_VERSION}`;

export interface MetaCallsApiOptions {
  accountId?: string;
  phoneNumberId?: string;
  accessToken?: string;
}

export interface PreAcceptCallOptions extends MetaCallsApiOptions {
  waCallId: string;
  userSdp: string;
}

export interface MetaTranscription {
  status: 'ENABLED';
  purpose: string;
  announcement_language: 'es';
}

export interface AcceptCallOptions extends MetaCallsApiOptions {
  transcription?: MetaTranscription;
  waCallId: string;
  userSdp: string;
}

export interface RejectCallOptions extends MetaCallsApiOptions {
  waCallId: string;
}

export interface TerminateCallOptions extends MetaCallsApiOptions {
  waCallId: string;
}

export type GetCallSettingsOptions = MetaCallsApiOptions;

/**
 * `NOT_SET` is a real value Meta returns, and it is NOT the same as
 * `DISABLED`: it means Calling was never configured on the number, so no
 * POST to /settings has ever been made. Observed live against a real
 * number — collapsing it into DISABLED loses the distinction between
 * "someone turned this off" and "nobody has set it up yet", which is
 * exactly what a diagnostic exists to tell apart.
 */
export type CallingStatus = 'ENABLED' | 'DISABLED' | 'NOT_SET';
export type CallIconVisibility = 'DEFAULT' | 'DISABLE_ALL' | 'NOT_SET';
export type CallbackPermissionStatus = 'ENABLED' | 'DISABLED' | 'NOT_SET';

export interface CallSettingsResult {
  /** Whether Calling is enabled on the number at all. */
  status: CallingStatus;
  /**
   * Whether the call button is shown to customers inside WhatsApp.
   * `DISABLE_ALL` hides it, which stops every inbound call at the source
   * — so it has to be surfaced alongside `status` when diagnosing "no
   * one can call us".
   */
  callIconVisibility: CallIconVisibility | null;
  /** Business-initiated callback permission. This product keeps it off. */
  callbackPermissionStatus: CallbackPermissionStatus | null;
}

interface MetaErrorResponse {
  error?: { message?: string; code?: number; type?: string };
}

async function throwMetaError(
  response: Response,
  fallback: string
): Promise<never> {
  let message = fallback;
  try {
    const data = (await response.json()) as MetaErrorResponse;
    if (data.error?.message) message = data.error.message;
  } catch {
    // response body wasn't JSON — keep fallback
  }
  throw new Error(message);
}

interface ResolvedMetaConfig {
  phoneNumberId: string;
  accessToken: string;
}

export async function resolveCallCredentials(
  options: MetaCallsApiOptions
): Promise<ResolvedMetaConfig> {
  if (options.phoneNumberId && options.accessToken) {
    return {
      phoneNumberId: options.phoneNumberId,
      accessToken: options.accessToken,
    };
  }

  if (!options.accountId) {
    throw new Error(
      'Either accountId or (phoneNumberId + accessToken) must be provided'
    );
  }

  const { data: config, error } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('phone_number_id, access_token')
    .eq('account_id', options.accountId)
    .single();

  if (error || !config) {
    throw new Error(`WhatsApp not configured for account ${options.accountId}`);
  }

  if (
    options.phoneNumberId &&
    options.phoneNumberId !== config.phone_number_id
  ) {
    throw new Error('Calling line has changed');
  }
  const accessToken = decrypt(config.access_token);
  return {
    phoneNumberId: config.phone_number_id,
    accessToken,
  };
}

/**
 * Perform a pre_accept handshake for an incoming call offer.
 */
export async function preAcceptCall(
  options: PreAcceptCallOptions
): Promise<{ success: boolean }> {
  const { phoneNumberId, accessToken } = await resolveCallCredentials(options);
  const url = `${META_CALLS_API_BASE}/${phoneNumberId}/calls`;

  const response = await fetch(url, {
    method: 'POST',
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      call_id: options.waCallId,
      action: 'pre_accept',
      session: { sdp_type: 'answer', sdp: options.userSdp },
    }),
  });

  if (!response.ok) {
    await throwMetaError(
      response,
      `Failed to pre-accept call ${options.waCallId}`
    );
  }

  const result = (await response.json()) as { success?: boolean };
  if (result.success !== true)
    throw new Error('Meta did not confirm the call action');
  return { success: true };
}

/**
 * Perform an accept action to confirm call connection.
 * Note: userSdp must be byte-identical to the userSdp sent during preAcceptCall.
 */
export async function acceptCall(
  options: AcceptCallOptions
): Promise<{ success: boolean }> {
  const { phoneNumberId, accessToken } = await resolveCallCredentials(options);
  const url = `${META_CALLS_API_BASE}/${phoneNumberId}/calls`;

  const response = await fetch(url, {
    method: 'POST',
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      call_id: options.waCallId,
      action: 'accept',
      session: { sdp_type: 'answer', sdp: options.userSdp },
      transcription: options.transcription,
    }),
  });

  if (!response.ok) {
    await throwMetaError(response, `Failed to accept call ${options.waCallId}`);
  }

  const result = (await response.json()) as { success?: boolean };
  if (result.success !== true)
    throw new Error('Meta did not confirm the call action');
  return { success: true };
}

/**
 * Reject an incoming call offer.
 */
export async function rejectCall(
  options: RejectCallOptions
): Promise<{ success: boolean }> {
  const { phoneNumberId, accessToken } = await resolveCallCredentials(options);
  const url = `${META_CALLS_API_BASE}/${phoneNumberId}/calls`;

  const response = await fetch(url, {
    method: 'POST',
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      call_id: options.waCallId,
      action: 'reject',
    }),
  });

  if (!response.ok) {
    await throwMetaError(response, `Failed to reject call ${options.waCallId}`);
  }

  const result = (await response.json()) as { success?: boolean };
  if (result.success !== true)
    throw new Error('Meta did not confirm the call action');
  return { success: true };
}

/**
 * Terminate an active call session.
 */
export async function terminateCall(
  options: TerminateCallOptions
): Promise<{ success: boolean }> {
  const { phoneNumberId, accessToken } = await resolveCallCredentials(options);
  const url = `${META_CALLS_API_BASE}/${phoneNumberId}/calls`;

  const response = await fetch(url, {
    method: 'POST',
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      call_id: options.waCallId,
      action: 'terminate',
    }),
  });

  if (!response.ok) {
    await throwMetaError(
      response,
      `Failed to terminate call ${options.waCallId}`
    );
  }

  const result = (await response.json()) as { success?: boolean };
  if (result.success !== true)
    throw new Error('Meta did not confirm the call action');
  return { success: true };
}

/**
 * Query calling capability status for the WhatsApp Business phone number.
 *
 * Reads the `/settings` edge, not `?fields=calling` on the phone-number
 * node: calling configuration lives on the settings edge, and the field
 * projection does not return it. Getting this wrong is silent — the
 * request succeeds and `calling` is simply absent, which this function
 * would have reported as DISABLED on a number where calling was in fact
 * enabled.
 */
export async function getCallSettings(
  options: GetCallSettingsOptions
): Promise<CallSettingsResult> {
  const { phoneNumberId, accessToken } = await resolveCallCredentials(options);
  const url = `${META_CALLS_API_BASE}/${phoneNumberId}/settings`;

  const response = await metaFetch('query', url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    await throwMetaError(
      response,
      `Failed to fetch call settings for phone number ${phoneNumberId}`
    );
  }

  const data = (await response.json()) as {
    calling?: {
      status?: CallingStatus;
      call_icon_visibility?: CallIconVisibility;
      callback_permission_status?: CallbackPermissionStatus;
    };
  };

  // A number with no `calling` block at all has never been provisioned
  // for Calling, which is the same situation NOT_SET describes — report
  // it as such rather than inventing a DISABLED that nobody chose.
  return {
    status: data.calling?.status ?? 'NOT_SET',
    callIconVisibility: data.calling?.call_icon_visibility ?? null,
    callbackPermissionStatus: data.calling?.callback_permission_status ?? null,
  };
}

// The permission query and the call action are independent. If Meta is
// unreachable or returns an unknown shape, no call request is sent.
export async function verifyOutboundPermission(
  options: MetaCallsApiOptions & {
    recipient: string;
    explicitGrantRequired: boolean;
    explicitGrantRecorded?: boolean;
  }
): Promise<boolean> {
  const { phoneNumberId, accessToken } = await resolveCallCredentials(options);
  const query = new URLSearchParams({
    [isWhatsAppUserId(options.recipient) ? 'recipient' : 'user_wa_id']:
      options.recipient,
  });
  const response = await fetch(
    `${META_CALLS_API_BASE}/${phoneNumberId}/call_permissions?${query}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(8000),
    }
  );
  if (!response.ok) throw new Error('Could not verify Meta call permission');
  const { permission, actions } = await response.json();
  if (
    !Array.isArray(actions) ||
    !actions.some(
      (action) =>
        action?.action_name === 'start_call' &&
        action.can_perform_action === true
    )
  )
    return false;
  if (permission?.status === 'temporary') {
    return (
      Number(permission.expiration_time ?? permission.expiration) * 1000 >
      Date.now()
    );
  }
  return (
    permission?.status === 'permanent' &&
    (!options.explicitGrantRequired || options.explicitGrantRecorded === true)
  );
}

export async function connectOutboundCall(
  options: MetaCallsApiOptions & {
    recipient: string;
    sdp: string;
    sessionId: string;
  }
): Promise<string> {
  const { phoneNumberId, accessToken } = await resolveCallCredentials(options);
  const response = await fetch(
    `${META_CALLS_API_BASE}/${phoneNumberId}/calls`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        action: 'connect',
        ...(isWhatsAppUserId(options.recipient)
          ? { recipient: options.recipient }
          : { to: options.recipient }),
        session: { sdp_type: 'offer', sdp: options.sdp },
        biz_opaque_callback_data: options.sessionId,
      }),
    }
  );
  if (!response.ok) throw new Error('Meta rejected the outbound call');
  const result = await response.json();
  if (typeof result.calls?.[0]?.id !== 'string')
    throw new Error('Meta did not return a call identifier');
  return result.calls[0].id;
}

export async function sendCallPermissionRequest(
  options: MetaCallsApiOptions & {
    recipient: string;
    text: string;
  }
): Promise<string> {
  const { phoneNumberId, accessToken } = await resolveCallCredentials(options);
  const response = await fetch(
    `${META_CALLS_API_BASE}/${phoneNumberId}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        ...recipientFields(options.recipient),
        type: 'interactive',
        interactive: {
          type: 'call_permission_request',
          action: { name: 'call_permission_request' },
          body: { text: options.text },
        },
      }),
    }
  );
  if (!response.ok) throw new Error('Meta rejected the permission request');
  const data = await response.json();
  if (typeof data.messages?.[0]?.id !== 'string')
    throw new Error('Meta did not return a message identifier');
  return data.messages[0].id;
}
