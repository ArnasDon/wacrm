import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiProvider, AiUsage } from './types'
import type { TokenEstimateBreakdown } from './token-estimate'

export type AiUsageOperation =
  | 'auto_reply'
  | 'draft'
  | 'summarize'
  | 'query_rewrite'

export interface LogAiUsageArgs {
  accountId: string
  /** Null for a draft not tied to one thread, or when the row was
   *  deleted between generation and logging. */
  conversationId: string | null
  mode: 'auto_reply' | 'draft' | 'summarize' | 'query_rewrite'
  /** Finer operation label; defaults to `mode`. */
  operation?: AiUsageOperation
  provider: AiProvider
  model: string
  /** Provider usage; a no-op when null (nothing worth recording). */
  usage: AiUsage | null
  /** Heuristic component estimates — not billing truth. */
  estimates?: Partial<TokenEstimateBreakdown> | null
  latencyMs?: number | null
}

/**
 * Best-effort append to `ai_usage_log` — one row per LLM call, for cost
 * visibility on the account's BYO key. NEVER throws: usage accounting
 * must not fail a reply the customer is waiting on, so any DB error is
 * logged and swallowed. Skips entirely when the provider didn't report
 * usage (we'd only be writing zeros).
 *
 * Pass the service-role admin client from the webhook, or the RLS-scoped
 * SSR client from a route — writes land either way (there's no
 * `authenticated` INSERT policy, so an SSR write relies on the service
 * role; callers that must persist from a route should pass the admin
 * client).
 */
export async function logAiUsage(
  db: SupabaseClient,
  args: LogAiUsageArgs,
): Promise<void> {
  if (!args.usage) return
  try {
    const row: Record<string, unknown> = {
      account_id: args.accountId,
      conversation_id: args.conversationId,
      mode: args.mode,
      operation: args.operation ?? args.mode,
      provider: args.provider,
      model: args.model,
      prompt_tokens: args.usage.promptTokens,
      completion_tokens: args.usage.completionTokens,
      total_tokens: args.usage.totalTokens,
    }
    if (args.estimates) {
      if (args.estimates.historyTokens != null) {
        row.est_history_tokens = args.estimates.historyTokens
      }
      if (args.estimates.knowledgeTokens != null) {
        row.est_knowledge_tokens = args.estimates.knowledgeTokens
      }
      if (args.estimates.systemTokens != null) {
        row.est_system_tokens = args.estimates.systemTokens
      }
      if (args.estimates.summaryTokens != null) {
        row.est_summary_tokens = args.estimates.summaryTokens
      }
    }
    if (args.latencyMs != null && Number.isFinite(args.latencyMs)) {
      row.latency_ms = Math.max(0, Math.round(args.latencyMs))
    }

    const { error } = await db.from('ai_usage_log').insert(row)
    if (error) {
      console.error('[ai usage] log insert failed:', error)
    }
  } catch (err) {
    console.error('[ai usage] log insert threw:', err)
  }
}
