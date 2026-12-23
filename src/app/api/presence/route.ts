import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { listAccountPresence, touchPresence } from '@/lib/db/repositories/platform.repo';
import { publishRealtimeEvent } from '@/lib/realtime/bus';

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const presence = await listAccountPresence(ctx.accountId);
    return NextResponse.json({ presence });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const body = (await request.json().catch(() => null)) as { status?: unknown } | null;
    const status = body?.status === 'away' ? 'away' : 'online';
    const row = await touchPresence(ctx.accountId, ctx.userId, status);
    publishRealtimeEvent({
      accountId: ctx.accountId,
      table: 'member_presence',
      eventType: 'UPDATE',
      new: row as unknown as Record<string, unknown>,
    });
    return NextResponse.json({ presence: row });
  } catch (err) {
    return toErrorResponse(err);
  }
}
