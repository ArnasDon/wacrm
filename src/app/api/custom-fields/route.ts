import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { createCustomField, listCustomFields } from '@/lib/db/repositories/contact.repo';

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const custom_fields = await listCustomFields(ctx.accountId);
    return NextResponse.json({ custom_fields });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => null)) as {
      field_name?: unknown;
      field_type?: unknown;
      field_options?: unknown;
    } | null;
    const fieldName = typeof body?.field_name === 'string' ? body.field_name.trim() : '';
    if (!fieldName) {
      return NextResponse.json({ error: 'field_name is required' }, { status: 400 });
    }
    const custom_field = await createCustomField(ctx.accountId, ctx.userId, {
      fieldName,
      fieldType: typeof body?.field_type === 'string' ? body.field_type : undefined,
      fieldOptions: body?.field_options,
    });
    return NextResponse.json({ custom_field }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
