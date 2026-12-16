import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasAccountPermission } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { isUuid } from '@/lib/calls/account'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireRole('viewer')
    const { id } = await params
    const notFound = () => Response.json({ error: 'Call unavailable' }, { status: 404 })
    if (!isUuid(id)) return notFound()
    const [control, own, team, lookup] = await Promise.all([
      hasAccountPermission(ctx, 'calls.control'),
      hasAccountPermission(ctx, 'calls.read_own'),
      hasAccountPermission(ctx, 'calls.read_team'),
      supabaseAdmin().from('call_sessions')
        .select('id, account_id, conversation_id, contact_id, status, direction, expires_at, outcome, offer_sdp, outgoing_sdp_answer, answered_by, ring_user_ids, hangup_started_at, last_seen_at')
        .eq('id', id).eq('account_id', ctx.accountId).maybeSingle(),
    ])
    if (lookup.error) throw lookup.error
    const row = lookup.data
    if (!row) return notFound()
    const rang = row.ring_user_ids.includes(ctx.userId)
    const handler = row.answered_by === ctx.userId
    if (!(team || (own && handler) || (control && (rang || handler)))) return notFound()
    // The browser holding the call polls here. Its heartbeat tells a live call
    // from one whose end never reached us.
    if (handler && ['claimed', 'connected'].includes(row.status) &&
      Date.now() - new Date(row.last_seen_at ?? 0).getTime() > 15_000) {
      const { error } = await supabaseAdmin().from('call_sessions').update({ last_seen_at: new Date().toISOString() })
        .eq('id', id).eq('account_id', ctx.accountId).is('outcome', null)
      if (error) console.warn('[calls] Heartbeat could not be recorded')
    }
    const canAnswer = control && rang && row.direction === 'USER_INITIATED' && row.status === 'ringing' &&
      !row.hangup_started_at && new Date(row.expires_at).getTime() > Date.now()
    return Response.json({
      id: row.id, accountId: row.account_id, conversationId: row.conversation_id, contactId: row.contact_id,
      status: row.status, direction: row.direction, expiresAt: row.expires_at, outcome: row.outcome,
      canAnswer, canControl: control && (handler || rang), offerSdp: canAnswer ? row.offer_sdp : undefined,
      // Meta can confirm the pickup before the browser has read the answer.
      outgoingAnswer: handler && control && !row.hangup_started_at && ['claimed', 'connected'].includes(row.status)
        ? row.outgoing_sdp_answer : undefined,
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return toErrorResponse(error)
  }
}
