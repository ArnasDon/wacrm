import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { requirePermission } from '@/lib/auth/permissions-server'
import { AI_STATUS_CONVERSATION_COLUMNS, readAiStatus, type AiStatusConversation } from '@/lib/ai/status'
import { supabaseAdmin } from '@/lib/supabase/admin'

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

/**
 * GET /api/ai/status?conversation=<id>
 *
 * Whether the assistant answers in that chat and, if not, why. Without
 * `conversation` it describes the account: `active`, `inhibited` or `off`.
 * Returns the `AiStatus` contract; no key or prompt leaves the server.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requirePermission('conversations.read')
    const id = new URL(request.url).searchParams.get('conversation')
    let conversation: AiStatusConversation | undefined
    if (id !== null) {
      if (!UUID.test(id)) return NextResponse.json({ error: 'Invalid conversation' }, { status: 400 })
      const { data, error } = await supabase.from('conversations')
        .select(AI_STATUS_CONVERSATION_COLUMNS)
        .eq('id', id).eq('account_id', accountId).maybeSingle<AiStatusConversation>()
      if (error) throw error
      if (!data) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
      conversation = data
    }
    return NextResponse.json(await readAiStatus(supabaseAdmin(), accountId, conversation), {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
