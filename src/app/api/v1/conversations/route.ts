import { requireApiKey } from '@/lib/auth/api-context';
import { okList, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import {
  parseListParams,
  buildPage,
  isUuid,
} from '@/lib/api/v1/pagination';
import { getContactById } from '@/lib/db/repositories/contact.repo';
import { listConversations } from '@/lib/db/repositories/inbox.repo';
import { normalizeConversation } from '@/lib/inbox/conversations';
import { serializeConversation } from '@/lib/api/v1/conversations';
import type { Conversation } from '@/types';

const STATUS_SET = new Set(['open', 'pending', 'closed']);

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'conversations:read');
    const { limit, cursor } = parseListParams(request);
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    const contactId = url.searchParams.get('contact_id');
    if (contactId && !isUuid(contactId)) {
      return fail('bad_request', "'contact_id' must be a contact id (UUID)", 400);
    }

    const all = await listConversations(ctx.accountId, {
      status:
        status && STATUS_SET.has(status)
          ? (status as 'open' | 'pending' | 'closed')
          : undefined,
      contactId: contactId ?? undefined,
      limit: 500,
    });

    const filtered = all
      .filter((r) => {
        if (!cursor) return true;
        if (r.created_at < cursor.createdAt) return true;
        return r.created_at === cursor.createdAt && r.id < cursor.id;
      })
      .sort((a, b) =>
        a.created_at === b.created_at
          ? b.id.localeCompare(a.id)
          : b.created_at.localeCompare(a.created_at),
      );

    const { items, nextCursor } = buildPage(filtered, limit);
    const contactIds = [...new Set(items.map((c) => c.contact_id))];
    const contacts = await Promise.all(
      contactIds.map(async (cid) => [cid, await getContactById(ctx.accountId, cid)] as const),
    );
    const contactMap = new Map(contacts);

    return okList(
      items.map((r) =>
        serializeConversation(
          normalizeConversation({
            ...r,
            contact: contactMap.get(r.contact_id) ?? undefined,
          } as unknown as Conversation),
        ),
      ),
      nextCursor,
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
