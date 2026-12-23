import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isUuid } from '@/lib/api/v1/pagination';
import { getContactById } from '@/lib/db/repositories/contact.repo';
import { getConversationById } from '@/lib/db/repositories/inbox.repo';
import { normalizeConversation } from '@/lib/inbox/conversations';
import { serializeConversation } from '@/lib/api/v1/conversations';
import type { Conversation } from '@/types';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireApiKey(request, 'conversations:read');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Conversation not found', 404);

    const conv = await getConversationById(ctx.accountId, id);
    if (!conv) return fail('not_found', 'Conversation not found', 404);

    const contact = await getContactById(ctx.accountId, conv.contact_id);
    return ok(
      serializeConversation(
        normalizeConversation({ ...conv, contact: contact ?? undefined } as unknown as Conversation),
      ),
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
