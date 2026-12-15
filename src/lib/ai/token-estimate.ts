/**
 * Rough token estimate for budgeting / usage breakdown.
 * Distinct from provider-reported usage — never treat as billing truth.
 * ~4 chars/token is a common English heuristic for prepaid BYO keys.
 */
export function estimateTokenCount(text: string): number {
  const t = text?.trim() ?? ''
  if (!t) return 0
  return Math.max(1, Math.ceil(t.length / 4))
}

export function estimateMessagesTokens(
  messages: Array<{ content: string }>,
): number {
  return messages.reduce((sum, m) => sum + estimateTokenCount(m.content), 0)
}

/** Heuristic component estimates — not billing truth. */
export interface TokenEstimateBreakdown {
  historyTokens: number
  knowledgeTokens: number
  systemTokens: number
  summaryTokens: number
}
