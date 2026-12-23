import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { deleteDeal, getDealById, updateDeal } from '@/lib/db/repositories/pipeline.repo';

const DEAL_STATUS_SET = new Set(['open', 'won', 'lost']);

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await getCurrentAccount();
    const { id } = await params;
    const deal = await getDealById(ctx.accountId, id);
    if (!deal) return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
    return NextResponse.json({ deal });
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

    const deal = await updateDeal(ctx.accountId, id, {
      ...(typeof body.pipeline_id === 'string' ? { pipelineId: body.pipeline_id } : {}),
      ...(typeof body.stage_id === 'string' ? { stageId: body.stage_id } : {}),
      ...(body.contact_id === null || typeof body.contact_id === 'string'
        ? { contactId: body.contact_id }
        : {}),
      ...(body.conversation_id === null || typeof body.conversation_id === 'string'
        ? { conversationId: body.conversation_id }
        : {}),
      ...(body.assigned_to === null || typeof body.assigned_to === 'string'
        ? { assignedTo: body.assigned_to }
        : {}),
      ...(typeof body.title === 'string' ? { title: body.title.trim() } : {}),
      ...(typeof body.value === 'number' && Number.isFinite(body.value)
        ? { value: body.value }
        : {}),
      ...(typeof body.currency === 'string' ? { currency: body.currency } : {}),
      ...(body.notes === null || typeof body.notes === 'string' ? { notes: body.notes } : {}),
      ...(body.expected_close_date === null
        ? { expectedCloseDate: null }
        : typeof body.expected_close_date === 'string'
          ? { expectedCloseDate: new Date(body.expected_close_date) }
          : {}),
      ...(typeof body.status === 'string' && DEAL_STATUS_SET.has(body.status)
        ? { status: body.status as 'open' | 'won' | 'lost' }
        : {}),
    });
    if (!deal) return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
    return NextResponse.json({ deal });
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
    const deleted = await deleteDeal(ctx.accountId, id);
    if (!deleted) return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
