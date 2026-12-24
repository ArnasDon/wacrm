import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { createDeal, listDeals, listPipelineStages } from '@/lib/db/repositories/pipeline.repo';

const DEAL_STATUS_SET = new Set(['open', 'won', 'lost']);

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const { searchParams } = new URL(request.url);
    const statusRaw = searchParams.get('status');
    const deals = await listDeals(ctx.accountId, {
      pipelineId: searchParams.get('pipeline_id') ?? undefined,
      stageId: searchParams.get('stage_id') ?? undefined,
      contactId: searchParams.get('contact_id') ?? undefined,
      status:
        statusRaw && DEAL_STATUS_SET.has(statusRaw)
          ? (statusRaw as 'open' | 'won' | 'lost')
          : undefined,
    });
    if (searchParams.get('include_stage') === '1' && deals.length > 0) {
      const pipelineIds = [...new Set(deals.map((d) => d.pipeline_id))];
      const stageLists = await Promise.all(
        pipelineIds.map((pid) => listPipelineStages(ctx.accountId, pid)),
      );
      const stageById = new Map(stageLists.flat().map((s) => [s.id, s]));
      return NextResponse.json({
        deals: deals.map((d) => ({ ...d, stage: stageById.get(d.stage_id) ?? null })),
      });
    }
    return NextResponse.json({ deals });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }
    const pipelineId = typeof body.pipeline_id === 'string' ? body.pipeline_id.trim() : '';
    const stageId = typeof body.stage_id === 'string' ? body.stage_id.trim() : '';
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!pipelineId || !stageId || !title) {
      return NextResponse.json(
        { error: 'pipeline_id, stage_id, and title are required' },
        { status: 400 },
      );
    }

    const status =
      typeof body.status === 'string' && DEAL_STATUS_SET.has(body.status)
        ? (body.status as 'open' | 'won' | 'lost')
        : undefined;

    const deal = await createDeal(ctx.accountId, ctx.userId, {
      pipelineId,
      stageId,
      title,
      contactId: typeof body.contact_id === 'string' ? body.contact_id : null,
      conversationId: typeof body.conversation_id === 'string' ? body.conversation_id : null,
      assignedTo: typeof body.assigned_to === 'string' ? body.assigned_to : null,
      value: typeof body.value === 'number' && Number.isFinite(body.value) ? body.value : undefined,
      currency: typeof body.currency === 'string' ? body.currency : undefined,
      notes: typeof body.notes === 'string' ? body.notes : null,
      expectedCloseDate:
        typeof body.expected_close_date === 'string' ? new Date(body.expected_close_date) : null,
      status,
    });
    return NextResponse.json({ deal }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
