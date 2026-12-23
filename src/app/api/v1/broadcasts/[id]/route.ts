import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isUuid } from '@/lib/api/v1/pagination';
import { getBroadcastById } from '@/lib/db/repositories/broadcast.repo';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireApiKey(request, 'broadcasts:send');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Broadcast not found', 404);

    const data = await getBroadcastById(ctx.accountId, id);
    if (!data) return fail('not_found', 'Broadcast not found', 404);

    return ok({
      id: data.id,
      name: data.name,
      template_name: data.template_name,
      template_language: data.template_language,
      status: data.status,
      total_recipients: data.total_recipients,
      sent_count: data.sent_count,
      delivered_count: data.delivered_count,
      read_count: data.read_count,
      replied_count: data.replied_count,
      failed_count: data.failed_count,
      created_at: data.created_at,
      updated_at: data.updated_at,
    });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
