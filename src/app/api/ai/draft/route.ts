import { isUuid } from '@/lib/http/uuid'
import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { assertAccountPermission, requirePermission } from '@/lib/auth/permissions-server'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadAiConfig } from '@/lib/ai/config'
import { buildConversationContext } from '@/lib/ai/context'
import { retrieveKnowledge } from '@/lib/ai/knowledge'
import { generateReply } from '@/lib/ai/generate'
import { buildSystemPrompt } from '@/lib/ai/defaults'
import { replyKnowledgeQuery } from '@/lib/ai/query'
import { logAiUsage } from '@/lib/ai/usage'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { AiError, type AiUsage } from '@/lib/ai/types'

/**
 * POST /api/ai/draft  (agent+)
 *
 * Body: { conversation_id }
 * Returns: { draft } — a suggested reply for the agent to edit + send.
 *
 * Uses the account's configured provider/key (BYO). Read-only: it never
 * sends or stores anything, just hands text back to the composer.
 */
export async function POST(request: Request) {
  try {
    const ctx = await requirePermission('conversations.write')
    await assertAccountPermission(ctx, 'conversations.read')
    const { supabase, accountId, userId } = ctx

    const userLimit = checkRateLimit(`ai-draft:${userId}`, RATE_LIMITS.aiDraft)
    if (!userLimit.success) return rateLimitResponse(userLimit)
    // Also cap the whole team's draws on the shared BYO provider key.
    const accountLimit = checkRateLimit(
      `ai-draft-acct:${accountId}`,
      RATE_LIMITS.aiDraftAccount,
    )
    if (!accountLimit.success) return rateLimitResponse(accountLimit)

    const body = await request.json().catch(() => null)
    const conversationId =
      body && typeof body.conversation_id === 'string' ? body.conversation_id : ''
    if (!conversationId) {
      return NextResponse.json(
        { error: 'conversation_id is required' },
        { status: 400 },
      )
    }

    if (!isUuid(conversationId)) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })

    // RLS scopes the SSR client to the caller's account, so a missing
    // row means "not yours / not found" either way.
    const { data: conversation, error: convErr } = await supabase
      .from('conversations')
      .select('id')
      .eq('id', conversationId)
      .maybeSingle()
    if (convErr) {
      console.error('[ai/draft] conversation lookup error:', convErr.code)
      return NextResponse.json({ error: 'Failed to load conversation' }, { status: 500 })
    }
    if (!conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    const config = await loadAiConfig(supabaseAdmin(), accountId).catch((err) => {
      // Decrypt failure — surface distinctly from "not configured".
      console.error('[ai/draft] loadAiConfig error:', err)
      throw new AiError('Stored API key could not be decrypted.', {
        code: 'key_decrypt_failed',
        status: 400,
      })
    })
    if (!config) {
      return NextResponse.json(
        {
          error: 'AI assistant is not set up. Enable it in Settings → AI Assistant.',
          code: 'ai_not_configured',
        },
        { status: 400 },
      )
    }

    const messages = await buildConversationContext(supabase, conversationId, config.contextMessages, {
      accountId,
      readImages: config.replyReadImages,
      readPdfs: config.replyReadPdfs,
    })
    // Nothing to draft from — a brand-new thread with no customer text
    // would otherwise produce a nonsensical reply-to-nothing.
    if (messages.length === 0) {
      return NextResponse.json(
        {
          error: 'No messages to draft from yet.',
          code: 'no_messages',
        },
        { status: 400 },
      )
    }

    const recordUsage = (usage: AiUsage | null) => {
      // The session role can't insert usage logs, and an unavailable
      // service client must not take down the draft.
      try {
        void logAiUsage(supabaseAdmin(), {
          accountId,
          conversationId,
          mode: 'draft',
          provider: config.provider,
          model: config.model,
          usage,
        })
      } catch (logErr) {
        console.error('[ai/draft] usage log skipped:', logErr)
      }
    }

    // Ground the draft in the account's knowledge base (best-effort —
    // returns [] when there's no KB or retrieval fails).
    const knowledge = await retrieveKnowledge(
      supabase,
      accountId,
      config,
      replyKnowledgeQuery(messages, config, recordUsage),
    )

    const systemPrompt = buildSystemPrompt({
      userPrompt: config.systemPrompt,
      mode: 'draft',
      knowledge,
    })

    const { text, handoff, usage } = await generateReply({
      config, systemPrompt, messages, retryWithoutRejectedAttachments: true,
    })

    recordUsage(usage)

    // Account prompts can accidentally request the auto-reply sentinel even
    // in draft mode. Never report success with an empty draft after stripping it.
    if (!text.trim()) {
      throw new AiError(
        handoff
          ? 'The assistant requested human review instead of a draft. Check the knowledge base or write the reply manually.'
          : 'The assistant returned an empty draft. Please try again.',
        { code: handoff ? 'handoff_required' : 'empty_response', status: 422 },
      )
    }

    return NextResponse.json({ draft: text })
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      )
    }
    return toErrorResponse(err)
  }
}
