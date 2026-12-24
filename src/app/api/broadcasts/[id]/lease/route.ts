import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  acquireBroadcastDeliveryLease,
  releaseBroadcastDeliveryLease,
  renewBroadcastDeliveryLease,
} from '@/lib/db/repositories/broadcast.repo';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('agent');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as {
      action?: unknown;
      held?: unknown;
    } | null;

    if (body?.action === 'acquire') {
      const lease = await acquireBroadcastDeliveryLease(ctx.accountId, id);
      if (!lease) {
        return NextResponse.json({ status: 'lost', lease: null });
      }
      return NextResponse.json({ status: 'held', lease: lease.toISOString() });
    }

    if (body?.action === 'renew') {
      if (typeof body.held !== 'string' || !body.held.trim()) {
        return NextResponse.json({ error: 'held is required' }, { status: 400 });
      }
      const heldDate = new Date(body.held);
      if (Number.isNaN(heldDate.getTime())) {
        return NextResponse.json({ error: 'Invalid held lease token' }, { status: 400 });
      }
      const lease = await renewBroadcastDeliveryLease(ctx.accountId, id, heldDate);
      if (!lease) {
        return NextResponse.json({ status: 'lost', lease: null });
      }
      return NextResponse.json({ status: 'held', lease: lease.toISOString() });
    }

    if (body?.action === 'release') {
      const heldDate =
        typeof body.held === 'string' && !Number.isNaN(new Date(body.held).getTime())
          ? new Date(body.held)
          : undefined;
      await releaseBroadcastDeliveryLease(ctx.accountId, id, heldDate);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
