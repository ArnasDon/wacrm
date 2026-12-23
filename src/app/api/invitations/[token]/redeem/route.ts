import { headers } from 'next/headers';
import { NextResponse } from 'next/server';

import { getSessionFromHeaders } from '@/lib/auth/auth';
import { toErrorResponse } from '@/lib/auth/account';
import { hashInviteToken } from '@/lib/auth/invitations';
import { redeemInvitationByTokenHash } from '@/lib/db/repositories/invitation.repo';
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`redeem:${ip}`, RATE_LIMITS.invitationRedeem);
  if (!limit.success) return rateLimitResponse(limit);

  const { token } = await params;
  if (!token || typeof token !== 'string') {
    return NextResponse.json(
      { error: t('invitations.missingToken') },
      { status: 400 },
    );
  }

  try {
    const session = await getSessionFromHeaders(await headers());
    if (!session) {
      return NextResponse.json({ error: t('common.unauthorized') }, { status: 401 });
    }

    const accountId = await redeemInvitationByTokenHash(
      session.user.id,
      hashInviteToken(token),
    );
    return NextResponse.json({ ok: true, accountId });
  } catch (err) {
    return toErrorResponse(err);
  }
}
