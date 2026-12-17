import { isUuid } from '@/lib/http/uuid'
import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { requirePermission } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/supabase/admin'

/**
 * Reserve a ringing call for one person, before their browser opens WebRTC.
 *
 * The offer is shared by everyone whose phone rings. If two browsers start
 * negotiating with it, the caller can lock onto the one that then loses the
 * race and the winner never gets audio.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requirePermission('calls.control')
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Call not found' }, { status: 404 })
    const body = await request.json().catch(() => null)
    const now = new Date().toISOString()
    const { data, error } = await supabaseAdmin().from('call_sessions')
      .update({ answered_by: ctx.userId, status: 'claimed', answered_at: now,
        transcription_skipped: body?.skipTranscription === true })
      .eq('id', id).eq('account_id', ctx.accountId).eq('direction', 'USER_INITIATED')
      .eq('status', 'ringing').is('answered_by', null).is('hangup_started_at', null)
      .gt('expires_at', now).contains('ring_user_ids', [ctx.userId])
      .select('id').maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Call is no longer available' }, { status: 409 })
    return NextResponse.json({ success: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}
