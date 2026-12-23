import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { deletePipeline, updatePipeline } from '@/lib/db/repositories/pipeline.repo';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('admin');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });
    const pipeline = await updatePipeline(ctx.accountId, id, name);
    if (!pipeline) return NextResponse.json({ error: 'Pipeline not found' }, { status: 404 });
    return NextResponse.json({ pipeline });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('admin');
    const { id } = await params;
    const deleted = await deletePipeline(ctx.accountId, id);
    if (!deleted) return NextResponse.json({ error: 'Pipeline not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
