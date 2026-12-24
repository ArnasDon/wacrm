import { requireApiKey } from '@/lib/auth/api-context';
import { ok, okList, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import {
  parseListParams,
  buildPage,
  isUuid,
} from '@/lib/api/v1/pagination';
import {
  addContactTagAtomic,
  createContact,
  createTag,
  findContactByPhone,
  getContactById,
  listContacts,
  listTags,
  type ContactDto,
  type TagDto,
} from '@/lib/db/repositories/contact.repo';

function serializeV1Contact(c: ContactDto, tagMap: Map<string, TagDto>) {
  return {
    id: c.id,
    phone: c.phone,
    name: c.name,
    email: c.email,
    company: c.company,
    avatar_url: c.avatar_url,
    tags: (c.tag_ids ?? [])
      .map((id) => tagMap.get(id))
      .filter((t): t is TagDto => Boolean(t))
      .map((t) => ({ id: t.id, name: t.name, color: t.color })),
    created_at: c.created_at,
    updated_at: c.updated_at,
  };
}

async function resolveOrCreateTagIds(
  accountId: string,
  userId: string,
  rawNames: string[],
): Promise<{ ids: string[]; tagMap: Map<string, TagDto> }> {
  const existing = await listTags(accountId);
  const byName = new Map(existing.map((t) => [t.name.trim().toLowerCase(), t]));
  const byId = new Map(existing.map((t) => [t.id, t]));
  const ids: string[] = [];

  for (const raw of rawNames) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    let tag = byName.get(key);
    if (!tag) {
      tag = await createTag(accountId, userId, { name: trimmed });
      byName.set(key, tag);
      byId.set(tag.id, tag);
    }
    ids.push(tag.id);
  }
  return { ids: [...new Set(ids)], tagMap: byId };
}

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'contacts:read');
    const { limit, cursor } = parseListParams(request);
    const url = new URL(request.url);
    const search = url.searchParams.get('search')?.trim() || undefined;
    const tag = url.searchParams.get('tag');
    if (tag && !isUuid(tag)) {
      return fail('bad_request', "'tag' must be a tag id (UUID)", 400);
    }

    const [{ contacts }, allTags] = await Promise.all([
      listContacts(ctx.accountId, {
        search,
        tagIds: tag ? [tag] : undefined,
        limit: 500,
      }),
      listTags(ctx.accountId),
    ]);

    const filtered = contacts
      .filter((c) => {
        if (!cursor) return true;
        if (c.created_at < cursor.createdAt) return true;
        return c.created_at === cursor.createdAt && c.id < cursor.id;
      })
      .sort((a, b) =>
        a.created_at === b.created_at
          ? b.id.localeCompare(a.id)
          : b.created_at.localeCompare(a.created_at),
      );

    const { items, nextCursor } = buildPage(filtered, limit);
    const tagMap = new Map(allTags.map((t) => [t.id, t]));
    return okList(
      items.map((c) => serializeV1Contact(c, tagMap)),
      nextCursor,
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'contacts:write');

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return fail('bad_request', 'Request body must be a JSON object', 400);
    }

    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    if (!phone) {
      return fail('bad_request', "'phone' is required", 400);
    }

    const auditUserId = ctx.createdBy ?? ctx.keyId;
    const existing = await findContactByPhone(ctx.accountId, phone);
    let contact: ContactDto;
    let created = false;

    if (existing) {
      contact = existing;
    } else {
      contact = await createContact(ctx.accountId, auditUserId, {
        phone,
        name: typeof body.name === 'string' ? body.name : null,
        email: typeof body.email === 'string' ? body.email : null,
        company: typeof body.company === 'string' ? body.company : null,
      });
      created = true;
    }

    let tagMap: Map<string, TagDto>;
    if (Array.isArray(body.tags)) {
      const names = body.tags.filter((t): t is string => typeof t === 'string');
      const resolved = await resolveOrCreateTagIds(ctx.accountId, auditUserId, names);
      tagMap = resolved.tagMap;
      for (const tid of resolved.ids) {
        await addContactTagAtomic(ctx.accountId, contact.id, tid);
      }
      contact = (await getContactById(ctx.accountId, contact.id)) ?? contact;
    } else {
      tagMap = new Map((await listTags(ctx.accountId)).map((t) => [t.id, t]));
    }

    return ok(serializeV1Contact(contact, tagMap), created ? 201 : 200);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
