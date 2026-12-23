import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { deleteCustomField, updateCustomField } from '@/lib/db/repositories/contact.repo';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('admin');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as {
      field_name?: unknown;
      field_type?: unknown;
      field_options?: unknown;
    } | null;
    const custom_field = await updateCustomField(ctx.accountId, id, {
      ...(typeof body?.field_name === 'string' ? { fieldName: body.field_name.trim() } : {}),
      ...(typeof body?.field_type === 'string' ? { fieldType: body.field_type } : {}),
      ...(body && 'field_options' in body ? { fieldOptions: body.field_options } : {}),
    });
    if (!custom_field) {
      return NextResponse.json({ error: 'Custom field not found' }, { status: 404 });
    }
    return NextResponse.json({ custom_field });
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
    const deleted = await deleteCustomField(ctx.accountId, id);
    if (!deleted) {
      return NextResponse.json({ error: 'Custom field not found' }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
