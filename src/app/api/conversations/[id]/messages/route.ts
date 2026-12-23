import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { listMessages } from '@/lib/db/repositories/inbox.repo';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await getCurrentAccount();
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const limit = Number(searchParams.get('limit') ?? 100);
    const beforeRaw = searchParams.get('before');
    const before = beforeRaw ? new Date(beforeRaw) : undefined;

    const messages = await listMessages(ctx.accountId, id, {
      limit: Number.isFinite(limit) ? limit : 100,
      before: before && !Number.isNaN(before.getTime()) ? before : undefined,
    });
    return NextResponse.json({ messages });
  } catch (err) {
    return toErrorResponse(err);
  }
}
