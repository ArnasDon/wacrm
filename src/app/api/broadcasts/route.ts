import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { listBroadcasts } from '@/lib/db/repositories/broadcast.repo';

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const broadcasts = await listBroadcasts(ctx.accountId);
    return NextResponse.json({ broadcasts });
  } catch (err) {
    return toErrorResponse(err);
  }
}
