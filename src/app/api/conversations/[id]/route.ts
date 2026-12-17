// ============================================================
// DELETE /api/conversations/[id] — owner only.
//
// Irreversible: the conversation, its messages and reactions, and its
// notifications all go (FK CASCADE), and the images the team sent are
// removed from the `chat-media` bucket. Linked deals survive with a
// NULL conversation_id — see migration 045, which also tightens the
// `conversations_delete` RLS policy to owner. That policy is the real
// boundary, since the dashboard inbox writes to PostgREST directly
// from the browser; `requireRole` here is belt-and-braces so the API
// can't be used to route around it either.
//
// Which files to remove is written down by the database as it deletes
// (migration 085), also when the chat goes with its contact. Here we only
// start that work at once instead of waiting for the cron.
// ============================================================

import { isUuid } from '@/lib/http/uuid'
import { after, NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { drainJobs } from '@/lib/jobs'
import { log } from '@/lib/observability/log'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { DELETE_MEDIA_JOB } from '@/lib/storage/delete-media'

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('owner')
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })

    const limit = checkRateLimit(
      `conversation:delete:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    )
    if (!limit.success) return rateLimitResponse(limit)

    const { error, count } = await ctx.supabase
      .from('conversations')
      .delete({ count: 'exact' })
      .eq('id', id)
      .eq('account_id', ctx.accountId)

    if (error) {
      console.error('[DELETE /api/conversations/[id]] delete error:', error)
      return NextResponse.json(
        { error: 'Failed to delete conversation' },
        { status: 500 },
      )
    }
    if (!count) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    after(async () => {
      try {
        await drainJobs({ kinds: [DELETE_MEDIA_JOB] })
      } catch (error) {
        // The files stay written down for the cron.
        log.error('jobs.drain_failed', { error })
      }
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
