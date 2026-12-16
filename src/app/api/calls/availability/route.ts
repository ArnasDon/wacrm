import { toErrorResponse } from '@/lib/auth/account'
import { requirePermission } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { isValidSchedule } from '@/lib/calls/account'

const columns = 'weekdays, work_start, work_end, pause_until, available_until'

export async function GET() {
  try {
    const ctx = await requirePermission('calls.control')
    const db = supabaseAdmin()
    const [{ data, error }, available] = await Promise.all([
      db.from('call_agent_schedule').select(columns)
        .eq('account_id', ctx.accountId).eq('user_id', ctx.userId).maybeSingle(),
      // The same rule that decides who rings, so this never promises more.
      db.rpc('call_available_agents', { p_account: ctx.accountId, p_at: new Date().toISOString() }),
    ])
    if (error || available.error) throw error || available.error
    return Response.json({ schedule: data, availableNow: (available.data as string[]).includes(ctx.userId) }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await requirePermission('calls.control')
    const body = await request.json().catch(() => null)
    const db = supabaseAdmin()
    let changes: Record<string, unknown>

    switch (body?.mode) {
      case 'schedule':
        if (!isValidSchedule(body.weekdays, body.work_start, body.work_end)) return Response.json({ error: 'Invalid schedule' }, { status: 400 })
        changes = { weekdays: body.weekdays, work_start: body.work_start, work_end: body.work_end }
        break
      case 'automatic':
        changes = { pause_until: null, available_until: null }
        break
      case 'workspace_schedule':
        changes = { weekdays: null, work_start: null, work_end: null }
        break
      case 'available':
        changes = { pause_until: null, available_until: new Date(Date.now() + 4 * 3600_000).toISOString() }
        break
      case 'pause': {
        if (body.duration === 'next_shift') {
          const { data, error } = await db.rpc('call_next_shift', { p_account: ctx.accountId, p_user: ctx.userId })
          if (error) throw error
          if (!data) return Response.json({ error: 'No next shift configured' }, { status: 409 })
          changes = { pause_until: data, available_until: null }
          break
        }
        if (![15, 30, 60].includes(body.duration)) return Response.json({ error: 'Invalid pause' }, { status: 400 })
        changes = { pause_until: new Date(Date.now() + body.duration * 60_000).toISOString(), available_until: null }
        break
      }
      default:
        return Response.json({ error: 'Invalid availability action' }, { status: 400 })
    }

    const { error } = await db.from('call_agent_schedule').upsert({
      account_id: ctx.accountId, user_id: ctx.userId, ...changes,
    }, { onConflict: 'account_id,user_id' })
    if (error) throw error
    return Response.json({ success: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}
