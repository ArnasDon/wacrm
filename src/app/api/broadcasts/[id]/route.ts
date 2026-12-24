import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  deleteBroadcast,
  finalizeBroadcastStatus,
  getBroadcastById,
  isBroadcastDeliveryInFlight,
} from '@/lib/db/repositories/broadcast.repo';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await getCurrentAccount();
    const { id } = await params;
    const broadcast = await getBroadcastById(ctx.accountId, id);
    if (!broadcast) {
      return NextResponse.json({ error: 'Broadcast not found' }, { status: 404 });
    }
    const deliveryInFlight = await isBroadcastDeliveryInFlight(ctx.accountId, id);
    return NextResponse.json({ broadcast, delivery_in_flight: deliveryInFlight });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('agent');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as {
      status?: unknown;
      held_lease?: unknown;
    } | null;

    if (body?.status !== 'sent' && body?.status !== 'failed') {
      return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
    }

    let heldLease: Date | null | undefined;
    if (body.held_lease === null) {
      heldLease = null;
    } else if (typeof body.held_lease === 'string' && body.held_lease.trim()) {
      const parsed = new Date(body.held_lease);
      if (Number.isNaN(parsed.getTime())) {
        return NextResponse.json({ error: 'Invalid held_lease' }, { status: 400 });
      }
      heldLease = parsed;
    }

    const updated = await finalizeBroadcastStatus(ctx.accountId, id, body.status, heldLease);
    if (!updated) {
      return NextResponse.json(
        { error: 'Broadcast not found or lease not held' },
        { status: 409 },
      );
    }
    return NextResponse.json({ broadcast: updated });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('agent');
    const { id } = await params;
    const deleted = await deleteBroadcast(ctx.accountId, id);
    if (!deleted) {
      return NextResponse.json({ error: 'Broadcast not found' }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
