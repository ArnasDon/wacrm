import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { getConversationById, updateConversation } from '@/lib/db/repositories/inbox.repo';
import { hydrateConversationsWithContacts } from '@/lib/inbox/hydrate-conversations';

const STATUS_SET = new Set(['open', 'pending', 'closed']);

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await getCurrentAccount();
    const { id } = await params;
    const conversation = await getConversationById(ctx.accountId, id);
    if (!conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }
    const includeContact = new URL(request.url).searchParams.get('include_contact') === '1';
    if (includeContact) {
      const [hydrated] = await hydrateConversationsWithContacts(ctx.accountId, [conversation]);
      return NextResponse.json({ conversation: hydrated });
    }
    return NextResponse.json({ conversation });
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
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const conversation = await updateConversation(ctx.accountId, ctx.userId, id, {
      ...(typeof body.status === 'string' && STATUS_SET.has(body.status)
        ? { status: body.status as 'open' | 'pending' | 'closed' }
        : {}),
      ...(body.assigned_agent_id === null || typeof body.assigned_agent_id === 'string'
        ? { assignedAgentId: body.assigned_agent_id }
        : {}),
      ...(typeof body.unread_count === 'number' && Number.isFinite(body.unread_count)
        ? { unreadCount: body.unread_count }
        : {}),
      ...(typeof body.ai_autoreply_disabled === 'boolean'
        ? { aiAutoreplyDisabled: body.ai_autoreply_disabled }
        : {}),
      ...(body.ai_handoff_summary === null || typeof body.ai_handoff_summary === 'string'
        ? { aiHandoffSummary: body.ai_handoff_summary }
        : {}),
    });

    if (!conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }
    return NextResponse.json({ conversation });
  } catch (err) {
    return toErrorResponse(err);
  }
}
