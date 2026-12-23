import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { getConversationById, updateConversation } from '@/lib/db/repositories/inbox.repo'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

type Params = { params: Promise<{ conversationId: string }> }

export async function POST(request: Request, { params }: Params) {
  try {
    const { accountId, userId } = await requireRole('agent')

    const limit = checkRateLimit(`ai-takeover:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const { conversationId } = await params
    const body = await request.json().catch(() => null)
    if (!body || typeof body.paused !== 'boolean') {
      return NextResponse.json({ error: t('ai.pausedRequired') }, { status: 400 })
    }
    const paused = body.paused as boolean
    const assignToMe = body.assign_to_me === true

    const conv = await getConversationById(accountId, conversationId)
    if (!conv) {
      return NextResponse.json({ error: t('common.conversationNotFound') }, { status: 404 })
    }

    const updated = await updateConversation(
      accountId,
      userId,
      conversationId,
      paused
        ? {
            aiAutoreplyDisabled: true,
            ...(assignToMe ? { assignedAgentId: userId } : {}),
          }
        : {
            aiAutoreplyDisabled: false,
            assignedAgentId: null,
            aiReplyCount: 0,
            aiHandoffSummary: null,
          },
    )

    if (!updated) {
      return NextResponse.json({ error: t('common.conversationNotFound') }, { status: 404 })
    }

    return NextResponse.json({ success: true, paused })
  } catch (err) {
    return toErrorResponse(err)
  }
}
