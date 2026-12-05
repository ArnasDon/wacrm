import { NextResponse } from 'next/server';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import {
  exchangeEmbeddedSignupCode,
  inspectBusinessToken,
} from '@/lib/whatsapp/meta-api';
import {
  explainMetaError,
  metaErrorPayload,
  type MetaConnectStep,
  type MetaErrorContext,
} from '@/lib/whatsapp/meta-error-explain';
import { connectWhatsAppNumber } from '@/lib/whatsapp/connect-number';
import {
  embeddedSignupServerConfig,
  generateRegistrationPin,
  parseEmbeddedSignupRequest,
  tokenExpiryIso,
  tokenGrantsWaba,
} from '@/lib/whatsapp/embedded-signup';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');
const LOG_TAG = 'whatsapp/embedded-signup';

// Service-role client: connectWhatsAppNumber needs it to see a number
// already claimed by another account (invisible under RLS).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _adminClient: any = null;
function supabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createAdminClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
  }
  return _adminClient;
}

function metaFailure(
  err: unknown,
  step: MetaConnectStep,
  ctx: MetaErrorContext
) {
  const explained = explainMetaError(err, step, ctx);
  console.error(`[${LOG_TAG}] Meta ${step} failed:`, explained.metaMessage, {
    code: explained.code,
    subcode: explained.subcode,
    fbtrace_id: explained.fbtraceId,
  });
  return NextResponse.json(
    { error: explained.summary, meta: metaErrorPayload(explained) },
    { status: explained.httpStatus }
  );
}

/**
 * POST /api/whatsapp/embedded-signup
 *
 * Finishes Meta Embedded Signup for the caller's account (admin or owner).
 * Body: { code, waba_id, phone_number_id, business_id?, event } — the
 * one-time code from FB.login plus the WA_EMBEDDED_SIGNUP session info.
 *
 * Steps (Tech Provider onboarding): exchange the code for the customer's
 * business token, confirm with /debug_token that the token belongs to this
 * app and was granted this WABA, then run the shared connect path with a
 * server-generated PIN: verify the number, check it lives under the WABA,
 * register it, subscribe the WABA to the app, save it encrypted.
 *
 * Answers in the same shape as POST /api/whatsapp/config, so the settings
 * page reuses its success and error banners.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin');

    const limit = await checkRateLimit(
      `whatsapp-admin:${userId}`,
      RATE_LIMITS.whatsappAdmin
    );
    if (!limit.success) return rateLimitResponse(limit);

    const server = embeddedSignupServerConfig();
    if (!server) {
      return NextResponse.json(
        { error: t('whatsappConfig.embeddedNotConfigured') },
        { status: 503 }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const parsed = parseEmbeddedSignupRequest(body);
    if (!parsed.ok) {
      return NextResponse.json(
        {
          error: t('whatsappConfig.embeddedInvalidField', {
            field: parsed.field,
          }),
          field: parsed.field,
        },
        { status: 400 }
      );
    }
    const { code, wabaId, phoneNumberId, businessId, event } = parsed.value;
    const metaCtx: MetaErrorContext = { phoneNumberId, wabaId };

    let businessToken: string;
    try {
      businessToken = await exchangeEmbeddedSignupCode({
        code,
        appId: server.appId,
        appSecret: server.appSecret,
      });
    } catch (err) {
      return metaFailure(err, 'exchange_code', metaCtx);
    }

    let tokenInfo;
    try {
      tokenInfo = await inspectBusinessToken({
        inputToken: businessToken,
        appId: server.appId,
        appSecret: server.appSecret,
      });
    } catch (err) {
      return metaFailure(err, 'token_scope', metaCtx);
    }

    if (
      !tokenInfo.isValid ||
      (tokenInfo.appId !== null && tokenInfo.appId !== server.appId)
    ) {
      console.error(
        `[${LOG_TAG}] business token is invalid or belongs to another app`,
        {
          is_valid: tokenInfo.isValid,
          app_id: tokenInfo.appId,
        }
      );
      return NextResponse.json(
        { error: t('whatsappConfig.embeddedTokenInvalid') },
        { status: 400 }
      );
    }

    // The WABA id comes from the browser. Only accept one the customer
    // actually granted this token in the popup.
    if (!tokenGrantsWaba(tokenInfo, wabaId)) {
      console.error(
        `[${LOG_TAG}] business token was not granted WABA ${wabaId}`
      );
      return NextResponse.json(
        {
          error: t('whatsappConfig.embeddedWabaNotGranted', { wabaId }),
          field: 'waba_id',
        },
        { status: 403 }
      );
    }

    const coexistence = event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING';

    const outcome = await connectWhatsAppNumber({
      supabase,
      admin: supabaseAdmin(),
      accountId,
      userId,
      phoneNumberId,
      wabaId,
      accessToken: businessToken,
      pin: coexistence ? undefined : generateRegistrationPin(),
      skipRegistration: coexistence,
      logTag: LOG_TAG,
      embedded: {
        businessId,
        tokenExpiresAt: tokenExpiryIso(tokenInfo.expiresAt),
      },
    });
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error);
    }
    console.error('Error in WhatsApp embedded signup POST:', error);
    return NextResponse.json(
      { error: t('common.internalServerError') },
      { status: 500 }
    );
  }
}
