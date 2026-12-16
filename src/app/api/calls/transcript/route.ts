import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasAccountPermission, requirePermission } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { isUuid } from '@/lib/calls/account'

function response(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('viewer')
    const params = new URL(request.url).searchParams
    const call = params.get('call')
    const conversation = params.get('conversation')
    const download = params.get('export') === '1'
    if (!call || call.length > 255 || !isUuid(conversation)) return response({ error: 'Invalid call' }, 400)
    const [own, team, exportAllowed, deleteAllowed, lookup] = await Promise.all([
      hasAccountPermission(ctx, 'transcripts.read_own'), hasAccountPermission(ctx, 'transcripts.read_team'),
      hasAccountPermission(ctx, 'transcripts.export'), hasAccountPermission(ctx, 'transcripts.delete'),
      supabaseAdmin().from('call_sessions').select('id, answered_by, ended_at')
        .eq('account_id', ctx.accountId).eq('conversation_id', conversation).eq('wa_call_id', call).maybeSingle(),
    ])
    if (lookup.error) throw lookup.error
    if (!lookup.data || !(team || (own && lookup.data.answered_by === ctx.userId))) {
      return response({ error: 'Call unavailable' }, 404)
    }
    const { data, error } = await supabaseAdmin().from('call_transcripts')
      .select('state, transcript_text, summary_text, summary_state')
      .eq('account_id', ctx.accountId).eq('call_session_id', lookup.data.id).maybeSingle()
    if (error) throw error
    if (download) {
      if (!exportAllowed) return response({ error: 'Export is not permitted' }, 403)
      if (!data?.transcript_text) return response({ error: 'Transcript unavailable' }, 404)
      return new Response(data.transcript_text, { headers: {
        'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="transcripcion.txt"',
        'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      } })
    }
    return response({ id: lookup.data.id, transcript: data, canExport: exportAllowed, canDelete: deleteAllowed })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await requirePermission('transcripts.delete')
    const id = new URL(request.url).searchParams.get('id')
    if (!isUuid(id)) return response({ error: 'Invalid call' }, 400)
    const { data, error } = await supabaseAdmin().from('call_transcripts').update({
      state: 'deleted', transcript_text: null, summary_text: null,
      media_id: null, media_digest: null, summary_state: 'idle', deleted_at: new Date().toISOString(),
    }).eq('account_id', ctx.accountId).eq('call_session_id', id).neq('state', 'deleted')
      .select('call_session_id').maybeSingle()
    if (error) throw error
    return data ? response({ success: true }) : response({ error: 'Transcript unavailable' }, 404)
  } catch (error) {
    return toErrorResponse(error)
  }
}
