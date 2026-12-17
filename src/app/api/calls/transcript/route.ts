import {
  requireFreshAuth,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { recordAudit } from '@/lib/audit/record';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/calls/account';

export async function DELETE(request: Request) {
  try {
    const ctx = await requireRole('owner');
    await requireFreshAuth(ctx);
    const id = new URL(request.url).searchParams.get('id');
    if (!isUuid(id))
      return Response.json({ error: 'Invalid call' }, { status: 400 });
    await recordAudit(ctx, 'transcripts.erasure_requested', {
      call_session_id: id,
    });
    const { data, error } = await supabaseAdmin().rpc('erase_call_document', {
      p_account: ctx.accountId,
      p_session: id,
    });
    if (error) throw error;
    return data
      ? Response.json({ success: true })
      : Response.json({ error: 'Transcript unavailable' }, { status: 404 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
