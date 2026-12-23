import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import {
  countUnreadUserNotifications,
  listNotificationReferenceNames,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '@/lib/db/repositories/platform.repo';
import { publishRealtimeEvent } from '@/lib/realtime/bus';

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const searchParams = new URL(request.url).searchParams;
    const limit = Number(searchParams.get('limit') ?? 50);
    const includeRefs = searchParams.get('include_refs') === '1';
    const [notifications, unread_count] = await Promise.all([
      listUserNotifications(ctx.accountId, ctx.userId, Number.isFinite(limit) ? limit : 50),
      countUnreadUserNotifications(ctx.accountId, ctx.userId),
    ]);
    if (includeRefs) {
      const { actorNames, contactNames } = await listNotificationReferenceNames(
        ctx.accountId,
        notifications,
      );
      return NextResponse.json({
        notifications,
        unread_count,
        actor_names: actorNames,
        contact_names: contactNames,
      });
    }
    return NextResponse.json({ notifications, unread_count });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const body = (await request.json().catch(() => null)) as {
      id?: unknown;
      mark_all?: unknown;
    } | null;

    if (body?.mark_all === true) {
      const updated = await markAllNotificationsRead(ctx.accountId, ctx.userId);
      if (updated > 0) {
        publishRealtimeEvent({
          accountId: ctx.accountId,
          userId: ctx.userId,
          table: 'notifications',
          eventType: 'UPDATE',
          new: { mark_all: true, read_at: new Date().toISOString() },
        });
      }
      return NextResponse.json({ ok: true, updated });
    }

    const id = typeof body?.id === 'string' ? body.id.trim() : '';
    if (!id) return NextResponse.json({ error: 'id or mark_all is required' }, { status: 400 });
    const readAt = new Date();
    const ok = await markNotificationRead(ctx.accountId, ctx.userId, id, readAt);
    if (!ok) return NextResponse.json({ error: 'Notification not found' }, { status: 404 });
    publishRealtimeEvent<{ id: string; read_at: string | null }>({
      accountId: ctx.accountId,
      userId: ctx.userId,
      table: 'notifications',
      eventType: 'UPDATE',
      new: { id, read_at: readAt.toISOString() },
      old: { id, read_at: null },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
