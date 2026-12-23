import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { listReactionsForConversation } from '@/lib/db/repositories/inbox.repo';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await getCurrentAccount();
    const { id } = await params;
    const reactions = await listReactionsForConversation(ctx.accountId, id);
    return NextResponse.json({ reactions });
  } catch (err) {
    return toErrorResponse(err);
  }
}
