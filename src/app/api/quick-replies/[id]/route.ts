import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  deleteQuickReply,
  getQuickReplyById,
  updateQuickReply,
} from '@/lib/db/repositories/inbox.repo';
import { isUuid } from '@/lib/api/v1/pagination';
import {
  resolveQuickReplyPatch,
  type StoredQuickReply,
} from '@/lib/quick-replies/patch';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

function notFound() {
  return NextResponse.json({ error: t('common.notFound') }, { status: 404 });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  let ctx;
  try {
    ctx = await requireRole('agent');
  } catch (err) {
    return toErrorResponse(err);
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 });
  }
  if (!isUuid(id)) return notFound();

  try {
    const stored = await getQuickReplyById(ctx.accountId, id);
    if (!stored) return notFound();

    const patch = resolveQuickReplyPatch(body, {
      kind: stored.kind,
      content_text: stored.content_text,
      interactive_payload: stored.interactive_payload,
    } as StoredQuickReply);
    if (!patch.ok) return NextResponse.json({ error: patch.error }, { status: 400 });

    if (Object.keys(patch.update).length === 0) {
      return NextResponse.json({ ok: true });
    }

    const u = patch.update as Record<string, unknown>;
    await updateQuickReply(ctx.accountId, id, {
      ...(typeof u.title === 'string' ? { title: u.title } : {}),
      ...(u.kind === 'text' || u.kind === 'interactive' ? { kind: u.kind } : {}),
      ...('content_text' in u
        ? { contentText: u.content_text as string | null }
        : {}),
      ...('interactive_payload' in u
        ? { interactivePayload: u.interactive_payload as Record<string, unknown> | null }
        : {}),
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  let ctx;
  try {
    ctx = await requireRole('agent');
  } catch (err) {
    return toErrorResponse(err);
  }

  if (!isUuid(id)) return notFound();

  try {
    const deleted = await deleteQuickReply(ctx.accountId, id);
    if (!deleted) return notFound();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
