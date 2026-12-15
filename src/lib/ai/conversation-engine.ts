import type { SupabaseClient } from '@supabase/supabase-js'
import { buildConversationContext } from './context'
import {
  buildContextualSearchQuery,
  buildSearchVariants,
  faqLooksRelevant,
  isContextDependentFollowUp,
} from './contextual-query'
import { ensureRollingSummary } from './conversation-summary'
import { aiInputTokenBudget, buildSystemPrompt } from './defaults'
import { fitMessagesToTokenBudget } from './input-budget'
import { retrieveKnowledge } from './knowledge'
import { capKnowledgeExcerpts, shouldRetrieveKnowledge } from './knowledge-policy'
import { latestUserMessage } from './query'
import {
  estimateMessagesTokens,
  estimateTokenCount,
  type TokenEstimateBreakdown,
} from './token-estimate'
import type { AiConfig, ChatMessage } from './types'
import { assertConversationInAccount } from '@/lib/whatsapp/conversation-scope'

export type { TokenEstimateBreakdown }

export interface ConversationTurnPrep {
  messages: ChatMessage[]
  latestUserText: string
  searchQuery: string
  knowledge: string[]
  systemPrompt: string
  summary: string | null
  estimates: TokenEstimateBreakdown
}

export interface CustomerProfileHint {
  name?: string | null
  email?: string | null
  phone?: string | null
  purpose?: string | null
}

/**
 * Central conversation-aware prep shared by website + WhatsApp auto-reply
 * (and reusable by draft/playground). Verifies account ownership, loads
 * chronological history + optional rolling summary, builds an
 * industry-independent contextual KB query (no extra LLM), retrieves
 * account-scoped FAQ excerpts, and assembles the system prompt.
 */
export async function prepareConversationAiTurn(opts: {
  db: SupabaseClient
  accountId: string
  conversationId: string
  config: AiConfig
  mode: 'draft' | 'auto_reply'
  identityReady?: boolean
  purpose?: string | null
  leadGateInstructions?: string | null
  customerProfile?: CustomerProfileHint | null
  /** When set, skip retrieve and use these excerpts (already contextualized). */
  knowledgeOverride?: string[]
  /**
   * Persist rolling summary updates. Default true for AI paths.
   * FAQ / AI-off callers should pass false.
   */
  persistSummary?: boolean
}): Promise<ConversationTurnPrep> {
  // Service-role callers bypass RLS — never trust conversationId alone.
  await assertConversationInAccount(
    opts.db,
    opts.conversationId,
    opts.accountId,
  )

  const persistSummary = opts.persistSummary !== false
  const { summary, estimatedTokens: summaryTokens } = await ensureRollingSummary({
    db: opts.db,
    accountId: opts.accountId,
    conversationId: opts.conversationId,
    persist: persistSummary,
  })

  const messages = await buildConversationContext(
    opts.db,
    opts.conversationId,
    undefined,
    opts.accountId,
  )
  // Summary lives only in the system prompt (not also prepended into
  // messages) so older context is not duplicated in the model input.
  const latestUserText = latestUserMessage(messages)
  const businessContext = opts.config.systemPrompt
  const searchQuery = buildContextualSearchQuery(messages, {
    purpose: opts.purpose ?? opts.customerProfile?.purpose,
    businessContext,
  })

  let knowledge: string[] = []
  if (opts.knowledgeOverride) {
    knowledge = opts.knowledgeOverride.filter((k) =>
      faqLooksRelevant(searchQuery || latestUserText, k),
    )
    // If relevance filter wiped everything but override had content, keep
    // override — caller already contextualized (e.g. website FAQ path).
    if (knowledge.length === 0 && opts.knowledgeOverride.length > 0) {
      knowledge = opts.knowledgeOverride
    }
  } else if (
    shouldRetrieveKnowledge({
      queryText: latestUserText || searchQuery,
      identityReady: opts.identityReady,
    })
  ) {
    knowledge = await retrieveKnowledgeMulti(
      opts.db,
      opts.accountId,
      opts.config,
      messages,
      {
        purpose: opts.purpose ?? opts.customerProfile?.purpose,
        businessContext,
      },
    )
  }

  const customerBlock = formatCustomerProfile(
    opts.customerProfile ??
      (opts.purpose
        ? { purpose: opts.purpose }
        : null),
  )

  // Soft input budget: fit history (incl. unusually long single messages),
  // then trim KB, then summary — so total estimated input stays bounded.
  const budget = aiInputTokenBudget()
  let summaryForPrompt = summary
  let summaryTok = summaryTokens
  let knowledgeForPrompt = knowledge

  const scaffoldSansKb = estimateTokenCount(
    buildSystemPrompt({
      userPrompt: opts.config.systemPrompt,
      mode: opts.mode,
      knowledge: [],
      leadGateInstructions: opts.leadGateInstructions,
      conversationSummary: null,
      customerProfile: customerBlock,
    }),
  )
  // Reserve ~15% of the budget for KB + summary after scaffold.
  const historyBudget = Math.max(
    500,
    Math.floor((budget - scaffoldSansKb) * 0.7),
  )
  const fittedMessages = fitMessagesToTokenBudget(messages, historyBudget)
  const historyTokens = estimateMessagesTokens(fittedMessages)

  let room = budget - historyTokens - scaffoldSansKb
  if (room < 0) room = 0

  if (estimateTokenCount(knowledgeForPrompt.join('\n')) > Math.floor(room * 0.65)) {
    const charBudget = Math.max(400, Math.floor(room * 0.65) * 4)
    knowledgeForPrompt = capKnowledgeExcerpts(knowledgeForPrompt, charBudget)
  }

  const afterKb = room - estimateTokenCount(knowledgeForPrompt.join('\n'))
  if (summaryForPrompt && summaryTok > Math.max(0, afterKb)) {
    const charBudget = Math.max(200, Math.max(0, afterKb) * 4)
    summaryForPrompt =
      summaryForPrompt.length > charBudget
        ? `${summaryForPrompt.slice(0, charBudget - 1).trimEnd()}…`
        : summaryForPrompt
    summaryTok = estimateTokenCount(summaryForPrompt)
  }

  const systemPrompt = buildSystemPrompt({
    userPrompt: opts.config.systemPrompt,
    mode: opts.mode,
    knowledge: knowledgeForPrompt,
    leadGateInstructions: opts.leadGateInstructions,
    conversationSummary: summaryForPrompt,
    customerProfile: customerBlock,
  })

  const estimates: TokenEstimateBreakdown = {
    historyTokens,
    knowledgeTokens: estimateTokenCount(knowledgeForPrompt.join('\n')),
    systemTokens: estimateTokenCount(systemPrompt),
    summaryTokens: summaryTok,
  }

  return {
    messages: fittedMessages,
    latestUserText,
    searchQuery,
    knowledge: knowledgeForPrompt,
    systemPrompt,
    summary: summaryForPrompt,
    estimates,
  }
}

async function retrieveKnowledgeMulti(
  db: SupabaseClient,
  accountId: string,
  config: AiConfig,
  messages: ChatMessage[],
  opts: { purpose?: string | null; businessContext?: string | null },
): Promise<string[]> {
  const variants = buildSearchVariants(messages, opts)
  const picked: string[] = []
  const seen = new Set<string>()

  for (const variant of variants.slice(0, 3)) {
    const batch = await retrieveKnowledge(db, accountId, config, variant)
    for (const para of batch) {
      const key = para.trim().slice(0, 160).toLowerCase()
      if (seen.has(key)) continue
      if (!faqLooksRelevant(variant, para) && variants.length > 1) {
        // Keep paragraphs that match any variant's content tokens.
        const anyHit = variants.some((v) => faqLooksRelevant(v, para))
        if (!anyHit) continue
      }
      seen.add(key)
      picked.push(para)
    }
    if (picked.length >= 12) break
  }
  return picked
}

function formatCustomerProfile(
  profile: CustomerProfileHint | null | undefined,
): string | null {
  if (!profile) return null
  const lines: string[] = []
  if (profile.name?.trim()) lines.push(`Name: ${profile.name.trim()}`)
  if (profile.email?.trim()) lines.push(`Email: ${profile.email.trim()}`)
  if (profile.phone?.trim()) lines.push(`Phone: ${profile.phone.trim()}`)
  if (profile.purpose?.trim()) {
    lines.push(`Enquiry / purpose: ${profile.purpose.trim()}`)
  }
  if (lines.length === 0) return null
  return lines.join('\n')
}

/**
 * Whether the website FAQ $0 shortcut is safe for this turn.
 * Context-dependent follow-ups must go through the AI pipeline.
 */
export function allowZeroCostFaqReply(opts: {
  latestUserText: string
  /** AI auto-reply configured and enabled. */
  aiEnabled: boolean
}): boolean {
  if (!opts.aiEnabled) {
    // AI off: local FAQ/rule-bot remains the only path.
    return true
  }
  if (isContextDependentFollowUp(opts.latestUserText)) return false
  return true
}
