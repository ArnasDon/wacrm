import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  createContactNote,
  deleteContactNote,
  listContactNotes,
} from '@/lib/db/repositories/contact.repo';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await getCurrentAccount();
    const { id } = await params;
    const notes = await listContactNotes(ctx.accountId, id);
    return NextResponse.json({ notes });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('agent');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as { note_text?: unknown } | null;
    const noteText = typeof body?.note_text === 'string' ? body.note_text.trim() : '';
    if (!noteText) {
      return NextResponse.json({ error: 'note_text is required' }, { status: 400 });
    }
    const note = await createContactNote(ctx.accountId, ctx.userId, id, noteText);
    return NextResponse.json({ note }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('agent');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as { note_id?: unknown } | null;
    const noteId = typeof body?.note_id === 'string' ? body.note_id.trim() : '';
    if (!noteId) {
      return NextResponse.json({ error: 'note_id is required' }, { status: 400 });
    }
    const deleted = await deleteContactNote(ctx.accountId, id, noteId);
    if (!deleted) return NextResponse.json({ error: 'Note not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
