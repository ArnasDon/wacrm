import { isUuid } from '@/lib/http/uuid'
import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { requirePermission } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { rejectCall, terminateCall } from '@/lib/whatsapp/calls-api'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requirePermission('calls.control')
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Call not found' }, { status: 404 })
    const body = await request.json().catch(() => null)
    const reject = body?.action === 'reject'
    const now = new Date().toISOString()
    const db = supabaseAdmin()
    const pending = db.from('call_sessions')
      .update({ hangup_started_at: now, end_reason: reject ? 'rejected_by_agent' : 'hung_up_by_agent' })
      .eq('id', id).eq('account_id', ctx.accountId).is('hangup_started_at', null)
    const { data: session, error } = await (reject
      ? pending.eq('status', 'ringing').gt('expires_at', now).contains('ring_user_ids', [ctx.userId])
      : pending.in('status', ['claimed', 'connected']).eq('answered_by', ctx.userId))
      .select('wa_call_id, phone_number_id').maybeSingle()
    if (error) throw error
    if (!session) return NextResponse.json({ error: 'Call is no longer available' }, { status: 409 })

    // Meta has not returned an identifier yet. The connect event ends the call
    // if it was created after all.
    if (!session.wa_call_id.startsWith('pending:')) try {
      const action = reject ? rejectCall : terminateCall
      await action({ accountId: ctx.accountId, phoneNumberId: session.phone_number_id, waCallId: session.wa_call_id })
    } catch {
      await db.from('call_sessions').update({ hangup_started_at: null, end_reason: null })
        .eq('id', id).eq('account_id', ctx.accountId).eq('hangup_started_at', now).is('outcome', null)
      return NextResponse.json({ error: 'Meta could not end the call' }, { status: 502 })
    }

    // Meta sends the final duration and outcome through the terminate webhook.
    const { error: updateError } = await db.from('call_sessions')
      .update({ status: reject ? 'rejected' : 'ended', ended_at: now, offer_sdp: '', answer_sdp: null })
      .eq('id', id).eq('account_id', ctx.accountId).eq('hangup_started_at', now).is('outcome', null)
    if (updateError) throw updateError
    return NextResponse.json({ success: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}
