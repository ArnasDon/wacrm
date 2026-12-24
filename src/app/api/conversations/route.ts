import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { findOrCreateConversation, listConversations } from '@/lib/db/repositories/inbox.repo';
import { hydrateConversationsWithContacts } from '@/lib/inbox/hydrate-conversations';
import { publishRealtimeEvent } from '@/lib/realtime/bus';

const STATUS_SET = new Set(['open', 'pending', 'closed']);

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const { searchParams } = new URL(request.url);
    const statusRaw = searchParams.get('status');
    const assigned = searchParams.get('assigned_agent_id');
    const contactId = searchParams.get('contact_id') ?? undefined;
    const unreadOnly = searchParams.get('unread_only') === '1' || searchParams.get('unread_only') === 'true';
    const includeContact = searchParams.get('include_contact') === '1';
    const limit = Number(searchParams.get('limit') ?? 100);

    const rows = await listConversations(ctx.accountId, {
      status:
        statusRaw && STATUS_SET.has(statusRaw)
          ? (statusRaw as 'open' | 'pending' | 'closed')
          : undefined,
      assignedAgentId: assigned === 'null' ? null : (assigned ?? undefined),
      contactId,
      unreadOnly: unreadOnly || undefined,
      limit: Number.isFinite(limit) ? limit : 100,
    });
    const conversations = includeContact
      ? await hydrateConversationsWithContacts(ctx.accountId, rows)
      : rows;
    return NextResponse.json({ conversations });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');
    const body = (await request.json().catch(() => null)) as { contact_id?: unknown } | null;
    const contactId = typeof body?.contact_id === 'string' ? body.contact_id.trim() : '';
    if (!contactId) {
      return NextResponse.json({ error: 'contact_id is required' }, { status: 400 });
    }
    const result = await findOrCreateConversation(ctx.accountId, ctx.userId, contactId);
    if (result.created) {
      publishRealtimeEvent({
        accountId: ctx.accountId,
        table: 'conversations',
        eventType: 'INSERT',
        new: result.conversation as unknown as Record<string, unknown>,
      });
    }
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
