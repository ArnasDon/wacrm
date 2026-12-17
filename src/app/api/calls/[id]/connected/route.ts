import { isUuid } from '@/lib/http/uuid'
import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { requirePermission } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { acceptCall, terminateCall } from '@/lib/whatsapp/calls-api'
import { prepareCallTranscription } from '@/lib/calls/transcription'

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requirePermission('calls.control')
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Call not found' }, { status: 404 })
    const db = supabaseAdmin()
    const now = new Date().toISOString()
    const { data: session, error } = await db.from('call_sessions')
      .update({ accept_started_at: now })
      .eq('id', id).eq('account_id', ctx.accountId).eq('answered_by', ctx.userId)
      .eq('status', 'claimed').eq('direction', 'USER_INITIATED').gt('expires_at', now)
      .not('pre_accepted_at', 'is', null).not('answer_sdp', 'is', null)
      .is('accept_started_at', null).is('hangup_started_at', null)
      .select('phone_number_id, wa_call_id, answer_sdp, contact_id, transcription_skipped').maybeSingle()
    if (error) throw error
    if (!session) {
      const { data: connected } = await db.from('call_sessions').select('id')
        .eq('id', id).eq('account_id', ctx.accountId).eq('answered_by', ctx.userId)
        .eq('status', 'connected').maybeSingle()
      return connected ? NextResponse.json({ success: true })
        : NextResponse.json({ error: 'Call is no longer available' }, { status: 409 })
    }

    const transcription = await prepareCallTranscription(ctx.accountId, id, session.contact_id, session.transcription_skipped)
    try {
      await acceptCall({ accountId: ctx.accountId, phoneNumberId: session.phone_number_id,
        waCallId: session.wa_call_id, userSdp: session.answer_sdp, transcription })
    } catch {
      await db.from('call_sessions').update({ status: 'failed', end_reason: 'accept_failed' })
        .eq('id', id).eq('account_id', ctx.accountId).eq('status', 'claimed')
      await terminateCall({ accountId: ctx.accountId, phoneNumberId: session.phone_number_id, waCallId: session.wa_call_id }).catch(() => {})
      return NextResponse.json({ error: 'Meta could not accept the call' }, { status: 502 })
    }

    const { data: connected, error: updateError } = await db.from('call_sessions').update({ status: 'connected', connected_at: new Date().toISOString() })
      .eq('id', id).eq('account_id', ctx.accountId).eq('status', 'claimed').is('hangup_started_at', null)
      .select('id').maybeSingle()
    if (updateError) throw updateError
    if (!connected) return NextResponse.json({ error: 'Call has ended' }, { status: 409 })
    return NextResponse.json({ success: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}
