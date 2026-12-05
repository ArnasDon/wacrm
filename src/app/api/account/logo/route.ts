// ============================================================
// /api/account/logo
//
//   POST   — upload the business logo (multipart field `file`). Admin+.
//   DELETE — remove it.                                          Admin+.
//
// The `account-logos` bucket (migration 062) has no client write
// policies: this route checks the caller's role, sniffs the file's real
// type from its first bytes, and writes with the service role under
// `<account_id>/`. The public URL is stored on accounts.logo_url.
// ============================================================

import { NextResponse } from 'next/server';
import { createClient as createAdminClient } from '@supabase/supabase-js';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { LOGO_BUCKET, LOGO_MAX_BYTES, sniffLogoType } from '@/lib/account/logo';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

function admin() {
  return createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

/** Every object under the account's folder, so old logos don't pile up. */
async function listAccountObjects(
  db: ReturnType<typeof admin>,
  accountId: string,
): Promise<string[]> {
  const { data, error } = await db.storage.from(LOGO_BUCKET).list(accountId, { limit: 100 });
  if (error || !data) return [];
  return data.map((o) => `${accountId}/${o.name}`);
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const limit = await checkRateLimit(`admin:logo:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!file || typeof file === 'string') {
      return NextResponse.json({ error: t('account.logoMissing') }, { status: 400 });
    }
    if (file.size > LOGO_MAX_BYTES) {
      return NextResponse.json(
        { error: t('account.logoTooLarge', { maxKb: Math.round(LOGO_MAX_BYTES / 1024) }) },
        { status: 400 },
      );
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = sniffLogoType(bytes);
    if (!type) {
      return NextResponse.json({ error: t('account.logoType') }, { status: 400 });
    }

    const db = admin();
    const previous = await listAccountObjects(db, ctx.accountId);
    // A fresh name each time, so browsers and CDNs never show a cached
    // old logo under the same URL.
    const path = `${ctx.accountId}/logo-${Date.now()}.${type.ext}`;
    const { error: uploadErr } = await db.storage
      .from(LOGO_BUCKET)
      .upload(path, bytes, { contentType: type.mime, upsert: false, cacheControl: '31536000' });
    if (uploadErr) {
      console.error('[POST /api/account/logo] upload error:', uploadErr);
      return NextResponse.json({ error: t('account.logoUploadFailed') }, { status: 500 });
    }
    const logoUrl = db.storage.from(LOGO_BUCKET).getPublicUrl(path).data.publicUrl;

    // Through the caller's session: accounts_update RLS requires admin+.
    const { data, error } = await ctx.supabase
      .from('accounts')
      .update({ logo_url: logoUrl })
      .eq('id', ctx.accountId)
      .select('id, name, logo_url')
      .single();
    if (error) {
      console.error('[POST /api/account/logo] update error:', error);
      await db.storage.from(LOGO_BUCKET).remove([path]);
      return NextResponse.json({ error: t('account.logoUploadFailed') }, { status: 500 });
    }

    if (previous.length > 0) {
      const { error: cleanupErr } = await db.storage.from(LOGO_BUCKET).remove(previous);
      if (cleanupErr) console.error('[POST /api/account/logo] cleanup error:', cleanupErr);
    }

    return NextResponse.json({ account: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE() {
  try {
    const ctx = await requireRole('admin');
    const limit = await checkRateLimit(`admin:logo:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const { data, error } = await ctx.supabase
      .from('accounts')
      .update({ logo_url: null })
      .eq('id', ctx.accountId)
      .select('id, name, logo_url')
      .single();
    if (error) {
      console.error('[DELETE /api/account/logo] update error:', error);
      return NextResponse.json({ error: t('account.logoRemoveFailed') }, { status: 500 });
    }

    const db = admin();
    const objects = await listAccountObjects(db, ctx.accountId);
    if (objects.length > 0) {
      const { error: removeErr } = await db.storage.from(LOGO_BUCKET).remove(objects);
      if (removeErr) console.error('[DELETE /api/account/logo] remove error:', removeErr);
    }

    return NextResponse.json({ account: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}
