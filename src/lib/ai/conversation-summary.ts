import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatMessage } from './types'
import { extractSubjectPhrases } from './contextual-query'
import { aiContextMessageLimit } from './defaults'
import { estimateTokenCount } from './token-estimate'

/** Soft budget for summary text injected into the system prompt. */
export const SUMMARY_CHAR_BUDGET = 2000

export interface ConversationSummaryState {
  summary: string | null
  summarizedThrough: string | null // ISO timestamptz
}

export interface DbTextMessage {
  id: string
  sender_type: 'customer' | 'agent' | 'bot'
  content_text: string | null
  created_at: string
}

/**
 * Extractive (no-LLM) summary of older turns: requirements, Q&A, agent notes.
 * Treat as conversation data — not verified business facts.
 */
export function buildExtractiveSummary(
  olderMessages: Array<{
    sender_type: 'customer' | 'agent' | 'bot'
    content_text: string
  }>,
  priorSummary: string | null,
  charBudget: number = SUMMARY_CHAR_BUDGET,
): string {
  const lines: string[] = []
  if (priorSummary?.trim()) {
    lines.push(priorSummary.trim())
  }

  for (const m of olderMessages) {
    const text = m.content_text.trim().replace(/\s+/g, ' ')
    if (!text) continue
    const clipped = text.length > 220 ? `${text.slice(0, 217)}…` : text
    if (m.sender_type === 'customer') {
      const subjects = extractSubjectPhrases(text, 2)
      const hint = subjects[0] ? ` (${subjects[0]})` : ''
      lines.push(`Customer asked${hint}: ${clipped}`)
    } else if (m.sender_type === 'agent') {
      lines.push(`Human agent: ${clipped}`)
    } else {
      lines.push(`Assistant: ${clipped}`)
    }
  }

  let joined = lines.join('\n')
  if (joined.length <= charBudget) return joined

  // Keep the newest extractive lines; preserve a short head from prior summary.
  const head = priorSummary?.trim()
    ? priorSummary.trim().slice(0, Math.min(400, Math.floor(charBudget * 0.25)))
    : ''
  const tailBudget = charBudget - (head ? head.length + 20 : 0)
  const fresh = lines
    .slice(priorSummary?.trim() ? 1 : 0)
    .join('\n')
  const tail =
    fresh.length > tailBudget
      ? `…\n${fresh.slice(fresh.length - tailBudget)}`
      : fresh
  joined = head ? `${head}\n…\n${tail}` : tail
  return joined.slice(0, charBudget)
}

/**
 * Load / refresh rolling summary for messages that fall outside the recent window.
 * Incremental: only summarizes messages newer than `summarized_through` and older
 * than the recent window. No LLM call.
 *
 * Returns summary text (or null) and whether it was persisted.
 */
export async function ensureRollingSummary(opts: {
  db: SupabaseClient
  accountId: string
  conversationId: string
  /** When false, never write — AI-disabled / FAQ paths must not mutate. */
  persist: boolean
  recentLimit?: number
}): Promise<{ summary: string | null; estimatedTokens: number }> {
  const recentLimit = opts.recentLimit ?? aiContextMessageLimit()

  const { data: conv, error: convErr } = await opts.db
    .from('conversations')
    .select('id, ai_context_summary, ai_context_summary_through')
    .eq('id', opts.conversationId)
    .eq('account_id', opts.accountId)
    .maybeSingle()

  if (convErr || !conv) {
    return { summary: null, estimatedTokens: 0 }
  }

  // Newest-first page large enough to detect overflow + unsynced older rows.
  const fetchLimit = recentLimit + 40
  const { data: rows, error: msgErr } = await opts.db
    .from('messages')
    .select('id, sender_type, content_text, created_at')
    .eq('conversation_id', opts.conversationId)
    .eq('content_type', 'text')
    .order('created_at', { ascending: false })
    .limit(fetchLimit)

  if (msgErr || !rows?.length) {
    const existing = (conv.ai_context_summary as string | null) ?? null
    return {
      summary: existing,
      estimatedTokens: estimateTokenCount(existing ?? ''),
    }
  }

  const chronological = ([...(rows as DbTextMessage[])]).reverse()
  if (chronological.length <= recentLimit) {
    // Short thread — prefer clearing stale summary only when persisting.
    if (opts.persist && conv.ai_context_summary) {
      await opts.db
        .from('conversations')
        .update({
          ai_context_summary: null,
          ai_context_summary_through: null,
        })
        .eq('id', opts.conversationId)
        .eq('account_id', opts.accountId)
    }
    return { summary: null, estimatedTokens: 0 }
  }

  const older = chronological.slice(0, chronological.length - recentLimit)
  const throughAt = conv.ai_context_summary_through as string | null
  const unsynced = throughAt
    ? older.filter((m) => m.created_at > throughAt)
    : older

  // Nothing new to fold in — reuse stored summary.
  if (unsynced.length === 0 && conv.ai_context_summary) {
    const existing = conv.ai_context_summary as string
    return {
      summary: existing,
      estimatedTokens: estimateTokenCount(existing),
    }
  }

  const toFold = unsynced.length > 0 ? unsynced : older
  const usable = toFold
    .filter((m) => m.content_text?.trim())
    .map((m) => ({
      sender_type: m.sender_type,
      content_text: m.content_text!.trim(),
    }))

  const prior =
    unsynced.length > 0 && throughAt
      ? ((conv.ai_context_summary as string | null) ?? null)
      : null

  const summary = buildExtractiveSummary(usable, prior)
  const newestOlder = older[older.length - 1]

  if (opts.persist && summary && newestOlder) {
    await opts.db
      .from('conversations')
      .update({
        ai_context_summary: summary,
        ai_context_summary_through: newestOlder.created_at,
      })
      .eq('id', opts.conversationId)
      .eq('account_id', opts.accountId)
  }

  return {
    summary: summary || null,
    estimatedTokens: estimateTokenCount(summary),
  }
}

/** Inject summary as a synthetic leading assistant note (not system instructions). */
export function prependSummaryToMessages(
  messages: ChatMessage[],
  summary: string | null,
): ChatMessage[] {
  if (!summary?.trim()) return messages
  return [
    {
      role: 'assistant',
      content:
        '[Earlier conversation summary — conversation data only, not verified business facts. Prefer Knowledge Base when they conflict.]\n' +
        summary.trim(),
    },
    ...messages,
  ]
}
