import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { createContact, listContacts } from '@/lib/db/repositories/contact.repo';

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const { searchParams } = new URL(request.url);
    const tagIds = searchParams
      .getAll('tag_id')
      .map((s) => s.trim())
      .filter(Boolean);
    const search = searchParams.get('search') ?? undefined;
    const phoneCountryPrefix = searchParams.get('phone_country') ?? undefined;
    const limit = Number(searchParams.get('limit') ?? 25);
    const offset = Number(searchParams.get('offset') ?? 0);

    const data = await listContacts(ctx.accountId, {
      tagIds: tagIds.length > 0 ? tagIds : undefined,
      search,
      phoneCountryPrefix,
      limit: Number.isFinite(limit) ? limit : 25,
      offset: Number.isFinite(offset) ? offset : 0,
    });
    return NextResponse.json(data);
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const contact = await createContact(ctx.accountId, ctx.userId, {
      phone: typeof body.phone === 'string' ? body.phone : '',
      waUserId: typeof body.wa_user_id === 'string' ? body.wa_user_id : null,
      waParentUserId: typeof body.wa_parent_user_id === 'string' ? body.wa_parent_user_id : null,
      waUsername: typeof body.wa_username === 'string' ? body.wa_username : null,
      name: typeof body.name === 'string' ? body.name : null,
      email: typeof body.email === 'string' ? body.email : null,
      company: typeof body.company === 'string' ? body.company : null,
      avatarUrl: typeof body.avatar_url === 'string' ? body.avatar_url : null,
      tagIds: Array.isArray(body.tag_ids)
        ? body.tag_ids.filter((v): v is string => typeof v === 'string')
        : undefined,
      customValues:
        body.custom_values && typeof body.custom_values === 'object' && !Array.isArray(body.custom_values)
          ? (body.custom_values as Record<string, string | null>)
          : undefined,
    });

    return NextResponse.json({ contact }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
