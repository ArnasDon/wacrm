import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  deleteContact,
  getContactById,
  setContactCustomValues,
  updateContact,
} from '@/lib/db/repositories/contact.repo';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await getCurrentAccount();
    const { id } = await params;
    const contact = await getContactById(ctx.accountId, id);
    if (!contact) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    return NextResponse.json({ contact });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('agent');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    let contact = await updateContact(ctx.accountId, id, {
      ...(typeof body.phone === 'string' ? { phone: body.phone } : {}),
      ...(body.name === null || typeof body.name === 'string' ? { name: body.name } : {}),
      ...(body.email === null || typeof body.email === 'string' ? { email: body.email } : {}),
      ...(body.company === null || typeof body.company === 'string' ? { company: body.company } : {}),
      ...(body.avatar_url === null || typeof body.avatar_url === 'string'
        ? { avatarUrl: body.avatar_url }
        : {}),
      ...(body.wa_username === null || typeof body.wa_username === 'string'
        ? { waUsername: body.wa_username }
        : {}),
    });

    if (
      contact &&
      body.custom_values &&
      typeof body.custom_values === 'object' &&
      !Array.isArray(body.custom_values)
    ) {
      contact = await setContactCustomValues(
        ctx.accountId,
        id,
        body.custom_values as Record<string, string | null>,
      );
    }

    if (!contact) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    return NextResponse.json({ contact });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('agent');
    const { id } = await params;
    const deleted = await deleteContact(ctx.accountId, id);
    if (!deleted) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
