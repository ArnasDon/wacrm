import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import {
  getAccountContextByUserId,
  updateAccountSettings,
  updateProfileAllowListed,
} from '@/lib/db/repositories/account.repo';

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const full = await getAccountContextByUserId(ctx.userId);
    if (!full) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }
    const account = await updateAccountSettings(ctx.accountId, {});
    return NextResponse.json({
      profile: full.profile,
      account: account
        ? {
            id: account.id,
            name: account.name,
            default_currency: account.defaultCurrency,
            reply_target_minutes: account.replyTargetMinutes,
          }
        : full.account,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    // Invariant #4: explicit field allow-list only.
    const patch: { fullName?: string; avatarUrl?: string | null; betaFeatures?: string[] } = {};
    if (typeof body.full_name === 'string') patch.fullName = body.full_name.trim();
    if (body.avatar_url === null || typeof body.avatar_url === 'string') {
      patch.avatarUrl = body.avatar_url;
    }
    if (
      Array.isArray(body.beta_features) &&
      body.beta_features.every((item) => typeof item === 'string')
    ) {
      patch.betaFeatures = body.beta_features;
    }

    const updated = await updateProfileAllowListed(ctx.accountId, ctx.userId, patch);
    if (!updated) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }
    return NextResponse.json({ profile: updated });
  } catch (err) {
    return toErrorResponse(err);
  }
}
