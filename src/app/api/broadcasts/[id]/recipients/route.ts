import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { listBroadcastRecipients } from '@/lib/db/repositories/broadcast.repo';

const STATUS_SET = new Set(['pending', 'sent', 'delivered', 'read', 'replied', 'failed']);

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await getCurrentAccount();
    const { id } = await params;
    const statusRaw = new URL(request.url).searchParams.get('status');
    const status =
      statusRaw && STATUS_SET.has(statusRaw)
        ? (statusRaw as 'pending' | 'sent' | 'delivered' | 'read' | 'replied' | 'failed')
        : undefined;
    const recipients = await listBroadcastRecipients(ctx.accountId, id, status);
    return NextResponse.json({ recipients });
  } catch (err) {
    return toErrorResponse(err);
  }
}
