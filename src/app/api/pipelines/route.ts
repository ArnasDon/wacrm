import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { createPipeline, listPipelines } from '@/lib/db/repositories/pipeline.repo';

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const pipelines = await listPipelines(ctx.accountId);
    return NextResponse.json({ pipelines });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => null)) as {
      name?: unknown;
      stages?: unknown;
    } | null;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });

    const stages = Array.isArray(body?.stages)
      ? body.stages
          .filter(
            (s): s is { name: string; color?: string } =>
              Boolean(s) && typeof s === 'object' && typeof (s as { name?: unknown }).name === 'string',
          )
          .map((s) => ({ name: s.name.trim(), color: typeof s.color === 'string' ? s.color : undefined }))
          .filter((s) => s.name.length > 0)
      : undefined;

    const pipeline = await createPipeline(ctx.accountId, ctx.userId, name, stages);
    return NextResponse.json({ pipeline }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
