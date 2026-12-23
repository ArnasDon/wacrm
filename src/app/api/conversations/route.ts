import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { findOrCreateConversation, listConversations } from '@/lib/db/repositories/inbox.repo';

const STATUS_SET = new Set(['open', 'pending', 'closed']);

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const { searchParams } = new URL(request.url);
    const statusRaw = searchParams.get('status');
    const assigned = searchParams.get('assigned_agent_id');
    const limit = Number(searchParams.get('limit') ?? 100);

    const conversations = await listConversations(ctx.accountId, {
      status:
        statusRaw && STATUS_SET.has(statusRaw)
          ? (statusRaw as 'open' | 'pending' | 'closed')
          : undefined,
      assignedAgentId: assigned === 'null' ? null : (assigned ?? undefined),
      limit: Number.isFinite(limit) ? limit : 100,
    });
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
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
