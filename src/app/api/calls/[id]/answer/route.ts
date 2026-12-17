import { isUuid } from '@/lib/http/uuid'
import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { requirePermission } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { preAcceptCall, rejectCall } from '@/lib/whatsapp/calls-api'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requirePermission('calls.control')
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Call not found' }, { status: 404 })
    const body = await request.json().catch(() => null)
    const sdp = body?.userSdp
    if (typeof sdp !== 'string' || !sdp.startsWith('v=0') || sdp.length > 65536) {
      return NextResponse.json({ error: 'Invalid SDP answer' }, { status: 400 })
    }

    const db = supabaseAdmin()
    const now = new Date().toISOString()
    const { data: session, error } = await db.from('call_sessions')
      .update({ answer_sdp: sdp })
      .eq('id', id).eq('account_id', ctx.accountId).eq('direction', 'USER_INITIATED')
      .eq('status', 'claimed').eq('answered_by', ctx.userId).is('answer_sdp', null).is('hangup_started_at', null)
      .gt('expires_at', now)
      .select('phone_number_id, wa_call_id').maybeSingle()
    if (error) throw error
    if (!session) return NextResponse.json({ error: 'Call is no longer available' }, { status: 409 })

    try {
      await preAcceptCall({ accountId: ctx.accountId, phoneNumberId: session.phone_number_id,
        waCallId: session.wa_call_id, userSdp: sdp })
    } catch {
      await db.from('call_sessions').update({ status: 'failed', end_reason: 'pre_accept_failed' })
        .eq('id', id).eq('account_id', ctx.accountId).eq('status', 'claimed')
      // Nobody can answer it any more: do not leave the customer waiting.
      await rejectCall({ accountId: ctx.accountId, phoneNumberId: session.phone_number_id, waCallId: session.wa_call_id }).catch(() => {})
      return NextResponse.json({ error: 'Meta could not pre-accept the call' }, { status: 502 })
    }

    const { data: ready, error: readyError } = await db.from('call_sessions')
      .update({ pre_accepted_at: new Date().toISOString() })
      .eq('id', id).eq('account_id', ctx.accountId).eq('status', 'claimed').is('hangup_started_at', null)
      .select('id').maybeSingle()
    if (readyError) throw readyError
    if (!ready) return NextResponse.json({ error: 'Call is no longer available' }, { status: 409 })
    return NextResponse.json({ success: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}
