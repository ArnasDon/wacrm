import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { listMessages, listOlderMessages } from '@/lib/db/repositories/inbox.repo';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await getCurrentAccount();
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const limit = Number(searchParams.get('limit') ?? 100);
    const capped = Number.isFinite(limit) ? limit : 100;
    const beforeRaw = searchParams.get('before');
    const beforeId = searchParams.get('before_id');
    const before = beforeRaw ? new Date(beforeRaw) : undefined;
    const validBefore = before && !Number.isNaN(before.getTime()) ? before : undefined;

    if (validBefore && beforeId) {
      // Returns newest-first older page (caller reverses to chronological order).
      const messages = await listOlderMessages(ctx.accountId, id, validBefore, beforeId, capped);
      return NextResponse.json({ messages });
    }

    const messages = await listMessages(ctx.accountId, id, {
      limit: capped,
      before: validBefore,
    });
    return NextResponse.json({ messages });
  } catch (err) {
    return toErrorResponse(err);
  }
}
