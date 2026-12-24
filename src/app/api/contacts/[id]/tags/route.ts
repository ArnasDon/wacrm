import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  addContactTagAtomic,
  removeContactTagAtomic,
} from '@/lib/db/repositories/contact.repo';
import { runAutomationsForTrigger } from '@/lib/automations/engine';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

async function readTagId(request: Request): Promise<string | null> {
  const body = (await request.json().catch(() => null)) as {
    tag_id?: unknown;
  } | null;
  return typeof body?.tag_id === 'string' && body.tag_id.trim()
    ? body.tag_id.trim()
    : null;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('agent');
    const { id: contactId } = await params;
    const tagId = await readTagId(request);
    if (!tagId) {
      return NextResponse.json({ error: t('contacts.tagIdRequired') }, { status: 400 });
    }

    const { added } = await addContactTagAtomic(ctx.accountId, contactId, tagId);
    if (!added) {
      return NextResponse.json({ ok: true, added: false, dispatched: false, reason: 'duplicate' });
    }

    await runAutomationsForTrigger({
      accountId: ctx.accountId,
      triggerType: 'tag_added',
      contactId,
      context: {
        tag_id: tagId,
        vars: { _tag_chain_depth: 1 },
      },
    });

    return NextResponse.json({ ok: true, added: true, dispatched: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('agent');
    const { id: contactId } = await params;
    const tagId = await readTagId(request);
    if (!tagId) {
      return NextResponse.json({ error: t('contacts.tagIdRequired') }, { status: 400 });
    }

    await removeContactTagAtomic(ctx.accountId, contactId, tagId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
