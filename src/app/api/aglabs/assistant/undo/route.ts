// AG LABS: undoes a note or stage move the assistant applied (#47).
// aglabs_undo_assistant_action (migration 9016) reverts it once, in one
// transaction; a deal someone moved again since is left alone.
import { NextResponse } from 'next/server'
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const headers = { 'Cache-Control': 'no-store' }

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const body = (await request.json().catch(() => null)) as { id?: unknown; kind?: unknown } | null
    const id = typeof body?.id === 'string' && UUID.test(body.id) ? body.id : null
    if (!id) return NextResponse.json({ error: 'invalid_action' }, { status: 400, headers })

    const db = supabaseAdmin()
    const { data, error } = body?.kind === 'deal_close'
      ? await db.rpc('aglabs_undo_tom_closure', { p_id: id, p_account_id: accountId, p_user_id: userId })
      : await db.rpc('aglabs_undo_assistant_action', { p_id: id, p_account_id: accountId })
    if (error) throw error
    const result = (data ?? {}) as { undone?: boolean; error?: string }
    if (result.error === 'changed') return NextResponse.json({ error: 'changed' }, { status: 409, headers })
    if (result.error) return NextResponse.json({ error: result.error }, { status: 400, headers })
    return NextResponse.json({ undone: true }, { headers })
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
      return toErrorResponse(err)
    }
    console.error('[aglabs/assistant/undo] failed', err)
    return NextResponse.json({ error: 'undo_failed' }, { status: 500, headers })
  }
}
