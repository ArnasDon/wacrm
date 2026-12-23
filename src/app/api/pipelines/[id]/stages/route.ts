import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  createPipelineStage,
  deletePipelineStage,
  listPipelineStages,
  reorderPipelineStages,
  updatePipelineStage,
} from '@/lib/db/repositories/pipeline.repo';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await getCurrentAccount();
    const { id } = await params;
    const stages = await listPipelineStages(ctx.accountId, id);
    return NextResponse.json({ stages });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('admin');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as {
      name?: unknown;
      color?: unknown;
      position?: unknown;
    } | null;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });
    const stage = await createPipelineStage(ctx.accountId, id, {
      name,
      color: typeof body?.color === 'string' ? body.color : undefined,
      position: typeof body?.position === 'number' ? body.position : undefined,
    });
    return NextResponse.json({ stage }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('admin');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as {
      stage_id?: unknown;
      name?: unknown;
      color?: unknown;
      position?: unknown;
      ordered_stage_ids?: unknown;
    } | null;

    if (
      Array.isArray(body?.ordered_stage_ids) &&
      body.ordered_stage_ids.every((s) => typeof s === 'string')
    ) {
      const stages = await reorderPipelineStages(ctx.accountId, id, body.ordered_stage_ids);
      return NextResponse.json({ stages });
    }

    const stageId = typeof body?.stage_id === 'string' ? body.stage_id.trim() : '';
    if (!stageId) {
      return NextResponse.json(
        { error: 'stage_id or ordered_stage_ids is required' },
        { status: 400 },
      );
    }

    const stage = await updatePipelineStage(ctx.accountId, id, stageId, {
      ...(typeof body?.name === 'string' ? { name: body.name.trim() } : {}),
      ...(typeof body?.color === 'string' ? { color: body.color.trim() } : {}),
      ...(typeof body?.position === 'number' ? { position: body.position } : {}),
    });
    if (!stage) return NextResponse.json({ error: 'Stage not found' }, { status: 404 });
    return NextResponse.json({ stage });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('admin');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as { stage_id?: unknown } | null;
    const stageId = typeof body?.stage_id === 'string' ? body.stage_id.trim() : '';
    if (!stageId) return NextResponse.json({ error: 'stage_id is required' }, { status: 400 });
    const deleted = await deletePipelineStage(ctx.accountId, id, stageId);
    if (!deleted) return NextResponse.json({ error: 'Stage not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
