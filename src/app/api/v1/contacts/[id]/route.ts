import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import {
  addContactTagAtomic,
  createTag,
  getContactById,
  listTags,
  removeContactTagAtomic,
  updateContact,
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

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireApiKey(request, 'contacts:read');
    const { id } = await params;
    const [contact, tags] = await Promise.all([
      getContactById(ctx.accountId, id),
      listTags(ctx.accountId),
    ]);
    if (!contact) return fail('not_found', 'Contact not found', 404);
    return ok(serializeV1Contact(contact, new Map(tags.map((t) => [t.id, t]))));
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireApiKey(request, 'contacts:write');
    const { id } = await params;

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return fail('bad_request', 'Request body must be a JSON object', 400);
    }

    const existing = await getContactById(ctx.accountId, id);
    if (!existing) return fail('not_found', 'Contact not found', 404);

    const patch: { name?: string | null; email?: string | null; company?: string | null } = {};
    for (const field of ['name', 'email', 'company'] as const) {
      if (!(field in body)) continue;
      const value = body[field];
      if (value === null || typeof value === 'string') {
        patch[field] = value;
      } else {
        return fail('bad_request', `'${field}' must be a string or null`, 400);
      }
    }

    let contact: ContactDto = existing;
    if (Object.keys(patch).length > 0) {
      const updated = await updateContact(ctx.accountId, id, patch);
      if (updated) contact = updated;
    }

    const allTags = await listTags(ctx.accountId);
    const byName = new Map(allTags.map((t) => [t.name.trim().toLowerCase(), t]));
    const tagMap = new Map(allTags.map((t) => [t.id, t]));

    if (Array.isArray(body.tags)) {
      const auditUserId = ctx.createdBy ?? ctx.keyId;
      const desiredIds = new Set<string>();
      for (const raw of body.tags) {
        if (typeof raw !== 'string') continue;
        const trimmed = raw.trim();
        if (!trimmed) continue;
        const key = trimmed.toLowerCase();
        let tag = byName.get(key);
        if (!tag) {
          tag = await createTag(ctx.accountId, auditUserId, { name: trimmed });
          byName.set(key, tag);
          tagMap.set(tag.id, tag);
        }
        desiredIds.add(tag.id);
      }
      const currentIds = new Set(contact.tag_ids ?? []);
      for (const tid of currentIds) {
        if (!desiredIds.has(tid)) await removeContactTagAtomic(ctx.accountId, id, tid);
      }
      for (const tid of desiredIds) {
        if (!currentIds.has(tid)) await addContactTagAtomic(ctx.accountId, id, tid);
      }
      contact = (await getContactById(ctx.accountId, id)) ?? contact;
    }

    return ok(serializeV1Contact(contact, tagMap));
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
