import { requireApiKey } from '@/lib/auth/api-context';
import { okList, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { parseListParams, buildPage } from '@/lib/api/v1/pagination';
import { getConversationById, listMessages } from '@/lib/db/repositories/inbox.repo';
import { serializeMessage } from '@/lib/api/v1/conversations';
import type { Message } from '@/types';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireApiKey(request, 'messages:read');
    const { id } = await params;
    const { limit, cursor } = parseListParams(request);

    const conv = await getConversationById(ctx.accountId, id);
    if (!conv) return fail('not_found', 'Conversation not found', 404);

    const all = await listMessages(ctx.accountId, id, { limit: 500 });
    const filtered = all
      .filter((m) => {
        if (!cursor) return true;
        if (m.created_at < cursor.createdAt) return true;
        return m.created_at === cursor.createdAt && m.id < cursor.id;
      })
      .sort((a, b) =>
        a.created_at === b.created_at
          ? b.id.localeCompare(a.id)
          : b.created_at.localeCompare(a.created_at),
      );

    const { items, nextCursor } = buildPage(filtered, limit);
    return okList(
      items.map((m) => serializeMessage(m as unknown as Message)),
      nextCursor,
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
