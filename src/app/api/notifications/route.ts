import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import {
  countUnreadUserNotifications,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '@/lib/db/repositories/platform.repo';

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const limit = Number(new URL(request.url).searchParams.get('limit') ?? 50);
    const [notifications, unread_count] = await Promise.all([
      listUserNotifications(ctx.accountId, ctx.userId, Number.isFinite(limit) ? limit : 50),
      countUnreadUserNotifications(ctx.accountId, ctx.userId),
    ]);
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
      return NextResponse.json({ ok: true, updated });
    }

    const id = typeof body?.id === 'string' ? body.id.trim() : '';
    if (!id) return NextResponse.json({ error: 'id or mark_all is required' }, { status: 400 });
    const ok = await markNotificationRead(ctx.accountId, ctx.userId, id);
    if (!ok) return NextResponse.json({ error: 'Notification not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
