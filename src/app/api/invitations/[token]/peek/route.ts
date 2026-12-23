import { NextResponse } from 'next/server';

import { hashInviteToken } from '@/lib/auth/invitations';
import { peekInvitationByTokenHash } from '@/lib/db/repositories/invitation.repo';
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`peek:${ip}`, RATE_LIMITS.invitationPeek);
  if (!limit.success) return rateLimitResponse(limit);

  const { token } = await params;
  if (!token || typeof token !== 'string') {
    return NextResponse.json(
      { ok: false, reason: 'not_found' },
      { status: 404 },
    );
  }

  try {
    const data = await peekInvitationByTokenHash(hashInviteToken(token));
    return NextResponse.json(data);
  } catch (err) {
    console.error('[peek] repository error:', err);
    return NextResponse.json(
      { ok: false, reason: 'server_error' },
      { status: 500 },
    );
  }
}
