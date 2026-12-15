import { faqLooksRelevant } from '@/lib/ai/contextual-query'

/**
 * Build a visitor-facing reply from matched FAQ paragraphs without an LLM.
 * Used for the $0 path (1 strong hit) and AI-off multi-match fallback.
 */
export function formatFaqLocalReply(matches: string[], maxChars = 1200): string | null {
  const cleaned = matches.map((m) => m.trim()).filter((m) => m.length >= 30)
  if (cleaned.length === 0) return null

  if (cleaned.length === 1) {
    return cleaned[0].slice(0, maxChars)
  }

  // Multiple matches, no Luna: join briefly so nothing important is dropped.
  const parts: string[] = []
  let used = 0
  for (const chunk of cleaned) {
    const next = chunk.slice(0, Math.min(chunk.length, maxChars - used))
    if (!next) break
    parts.push(next)
    used += next.length + 2
    if (used >= maxChars) break
  }
  if (parts.length === 0) return null
  return parts.join('\n\n').slice(0, maxChars)
}

/** True when FTS returned a single usable FAQ paragraph for the $0 path. */
export function isSingleStrongFaqHit(matches: string[]): boolean {
  return matches.filter((m) => m.trim().length >= 30).length === 1
}

/**
 * $0 FAQ path requires one usable paragraph that actually shares
 * content tokens with the query — length alone is not a strong match.
 */
export function isStrongRelevantFaqHit(
  query: string,
  matches: string[],
): boolean {
  const usable = matches.map((m) => m.trim()).filter((m) => m.length >= 30)
  if (usable.length !== 1) return false
  return faqLooksRelevant(query, usable[0])
}
