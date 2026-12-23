import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { createQuickReply, listQuickReplies } from '@/lib/db/repositories/inbox.repo';
import { validateInteractivePayload } from '@/lib/whatsapp/interactive';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const quick_replies = await listQuickReplies(ctx.accountId);
    return NextResponse.json({ quick_replies });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  let ctx;
  try {
    ctx = await requireRole('agent');
  } catch (err) {
    return toErrorResponse(err);
  }

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 });

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const kind = body.kind === 'interactive' ? 'interactive' : 'text';
  if (!title) {
    return NextResponse.json({ error: t('quickReplies.titleRequired') }, { status: 400 });
  }

  let contentText: string | null = null;
  let interactivePayload: Record<string, unknown> | null = null;

  if (kind === 'interactive') {
    const result = validateInteractivePayload(body.interactive_payload);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    interactivePayload = body.interactive_payload as Record<string, unknown>;
  } else {
    const text = typeof body.content_text === 'string' ? body.content_text : '';
    if (!text.trim()) {
      return NextResponse.json(
        { error: t('quickReplies.contentTextRequired') },
        { status: 400 },
      );
    }
    contentText = text;
  }

  try {
    const quick_reply = await createQuickReply(ctx.accountId, ctx.userId, {
      title,
      kind,
      contentText,
      interactivePayload,
    });
    return NextResponse.json({ quick_reply }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
