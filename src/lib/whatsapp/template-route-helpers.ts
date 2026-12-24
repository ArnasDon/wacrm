import { NextResponse } from 'next/server';
import { requireRole, type AccountContext } from '@/lib/auth/account';
import { getWhatsappConfig } from '@/lib/db/repositories/whatsapp.repo';
import { decrypt } from '@/lib/whatsapp/encryption';
import type { TemplatePayload } from '@/lib/whatsapp/template-validators';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

type Failure = { ok: false; response: NextResponse };

export function isTemplatesDryRun(): boolean {
  return (
    process.env.WHATSAPP_TEMPLATES_DRY_RUN === 'true' ||
    process.env.WHATSAPP_TEMPLATES_DRY_RUN === '1'
  );
}

export async function requireTemplateAdmin(): Promise<
  { ok: true; ctx: AccountContext } | Failure
> {
  const ctx = await requireRole('admin');
  const limit = checkRateLimit(`whatsapp-admin:${ctx.userId}`, RATE_LIMITS.whatsappAdmin);
  if (!limit.success) return { ok: false, response: rateLimitResponse(limit) };
  return { ok: true, ctx };
}

export async function readTemplatePayload(
  request: Request,
): Promise<{ ok: true; payload: TemplatePayload } | Failure> {
  try {
    return { ok: true, payload: (await request.json()) as TemplatePayload };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: t('templates.invalidJsonBody') }, { status: 400 }),
    };
  }
}

export function templatePayloadColumns(payload: TemplatePayload) {
  return {
    header_type: payload.header_type ?? null,
    header_content: payload.header_content ?? null,
    header_media_url: payload.header_media_url ?? null,
    header_handle: payload.header_handle ?? null,
    body_text: payload.body_text,
    footer_text: payload.footer_text ?? null,
    buttons: payload.buttons ?? null,
    sample_values: payload.sample_values ?? null,
  };
}

export function templatePayloadRepoFields(payload: TemplatePayload) {
  return {
    headerType: (payload.header_type ?? null) as 'text' | 'image' | 'video' | 'document' | null,
    headerContent: payload.header_content ?? null,
    headerMediaUrl: payload.header_media_url ?? null,
    headerHandle: payload.header_handle ?? null,
    bodyText: payload.body_text,
    footerText: payload.footer_text ?? null,
    buttons: (payload.buttons ?? null) as unknown[] | null,
    sampleValues: payload.sample_values ?? null,
  };
}

export async function loadWabaCredentials(
  accountId: string,
): Promise<{ ok: true; wabaId: string; accessToken: string } | Failure> {
  const config = await getWhatsappConfig(accountId);
  if (!config) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: t('common.whatsappNotConfiguredConnect') },
        { status: 400 },
      ),
    };
  }
  if (!config.waba_id) {
    return {
      ok: false,
      response: NextResponse.json({ error: t('common.wabaIdMissing') }, { status: 400 }),
    };
  }
  return {
    ok: true,
    wabaId: config.waba_id,
    accessToken: decrypt(config.access_token),
  };
}
