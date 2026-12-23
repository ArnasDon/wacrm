import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  getWhatsappConfig,
  upsertWhatsappConfig,
} from '@/lib/db/repositories/whatsapp.repo';

function toSafeConfig(cfg: NonNullable<Awaited<ReturnType<typeof getWhatsappConfig>>>) {
  return {
    id: cfg.id,
    account_id: cfg.account_id,
    user_id: cfg.user_id,
    phone_number_id: cfg.phone_number_id,
    waba_id: cfg.waba_id,
    status: cfg.status,
    mirror_inbound_media: cfg.mirror_inbound_media,
    registered_at: cfg.registered_at,
    subscribed_apps_at: cfg.subscribed_apps_at,
    last_registration_error: cfg.last_registration_error,
    created_at: cfg.created_at,
    updated_at: cfg.updated_at,
    has_access_token: Boolean(cfg.access_token),
    has_verify_token: Boolean(cfg.verify_token),
  };
}

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const cfg = await getWhatsappConfig(ctx.accountId);
    return NextResponse.json({ config: cfg ? toSafeConfig(cfg) : null });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => null)) as {
      mirror_inbound_media?: unknown;
    } | null;
    if (typeof body?.mirror_inbound_media !== 'boolean') {
      return NextResponse.json(
        { error: 'mirror_inbound_media must be a boolean' },
        { status: 400 },
      );
    }
    const existing = await getWhatsappConfig(ctx.accountId);
    if (!existing) {
      return NextResponse.json({ error: 'WhatsApp config not found' }, { status: 404 });
    }
    const updated = await upsertWhatsappConfig(ctx.accountId, ctx.userId, {
      phoneNumberId: existing.phone_number_id,
      wabaId: existing.waba_id,
      accessToken: existing.access_token,
      verifyToken: existing.verify_token,
      mirrorInboundMedia: body.mirror_inbound_media,
    });
    return NextResponse.json({ config: toSafeConfig(updated) });
  } catch (err) {
    return toErrorResponse(err);
  }
}
