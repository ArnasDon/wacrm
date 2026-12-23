import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { createTag, listTags } from '@/lib/db/repositories/contact.repo';

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const tags = await listTags(ctx.accountId);
    return NextResponse.json({ tags });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => null)) as {
      name?: unknown;
      color?: unknown;
    } | null;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });
    const color = typeof body?.color === 'string' && body.color.trim() ? body.color.trim() : undefined;
    const tag = await createTag(ctx.accountId, ctx.userId, { name, color });
    return NextResponse.json({ tag }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
