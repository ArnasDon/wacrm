import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { transitionBroadcastRecipientStatus } from '@/lib/db/repositories/broadcast.repo';

const ALLOWED_STATUSES = new Set(['sent', 'failed']);

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string; recipientId: string }> },
) {
  try {
    const ctx = await requireRole('agent');
    const { recipientId } = await params;
    const body = (await request.json().catch(() => null)) as {
      status?: unknown;
      whatsapp_message_id?: unknown;
      error_message?: unknown;
    } | null;

    if (typeof body?.status !== 'string' || !ALLOWED_STATUSES.has(body.status)) {
      return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
    }

    const result = await transitionBroadcastRecipientStatus(
      ctx.accountId,
      recipientId,
      body.status as 'sent' | 'failed',
      {
        whatsappMessageId:
          body.whatsapp_message_id === null
            ? null
            : typeof body.whatsapp_message_id === 'string'
              ? body.whatsapp_message_id
              : undefined,
        errorMessage:
          body.error_message === null
            ? null
            : typeof body.error_message === 'string'
              ? body.error_message
              : undefined,
      },
    );

    if (!result.recipient) {
      return NextResponse.json({ error: 'Recipient not found' }, { status: 404 });
    }

    return NextResponse.json({ changed: result.changed, recipient: result.recipient });
  } catch (err) {
    return toErrorResponse(err);
  }
}
