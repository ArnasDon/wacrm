import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { deleteTag, updateTag } from '@/lib/db/repositories/contact.repo';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('admin');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as {
      name?: unknown;
      color?: unknown;
    } | null;
    const tag = await updateTag(ctx.accountId, id, {
      ...(typeof body?.name === 'string' ? { name: body.name.trim() } : {}),
      ...(typeof body?.color === 'string' ? { color: body.color.trim() } : {}),
    });
    if (!tag) return NextResponse.json({ error: 'Tag not found' }, { status: 404 });
    return NextResponse.json({ tag });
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
    const deleted = await deleteTag(ctx.accountId, id);
    if (!deleted) return NextResponse.json({ error: 'Tag not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
