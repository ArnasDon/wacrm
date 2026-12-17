import {
  requireFreshAuth,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { recordAudit } from '@/lib/audit/record';
import { streamText } from '@/lib/export/stream';
import { transcriptLines } from '@/lib/export/transcripts';
import { isUuid } from '@/lib/http/uuid';
import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';

function validDay(day: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  );
}

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('owner');
    await requireFreshAuth(ctx);
    const params = new URL(request.url).searchParams;
    const conversation = params.get('conversation');
    const from = params.get('from');
    const to = params.get('to');
    if (
      (conversation !== null && !isUuid(conversation)) ||
      (from !== null && !validDay(from)) ||
      (to !== null && !validDay(to)) ||
      (from && to && from > to)
    ) {
      return Response.json({ error: 'Invalid filter' }, { status: 400 });
    }
    await recordAudit(ctx, 'transcripts.exported', {
      filtered: Boolean(from || to || conversation),
    });
    const stream = streamText(
      transcriptLines(supabaseAdmin(), ctx.accountId, {
        conversation,
        from,
        to,
      }),
      () => log.error('transcripts.export_failed', { accountId: ctx.accountId })
    );
    return new Response(stream, {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Content-Disposition': 'attachment; filename="transcripts.jsonl"',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
