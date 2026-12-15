import {
  KNOWLEDGE_CHAR_BUDGET,
  KNOWLEDGE_MATCH_COUNT,
} from './defaults'

/**
 * Soft fuse: keep all strong FAQ matches until the character budget is
 * exhausted (drop weakest / later matches last). Not a hard "max 3 topics".
 */
export function capKnowledgeExcerpts(
  excerpts: string[],
  budget: number = KNOWLEDGE_CHAR_BUDGET,
): string[] {
  if (excerpts.length === 0 || budget <= 0) return []
  const out: string[] = []
  let used = 0
  for (const raw of excerpts) {
    const text = raw.trim()
    if (!text) continue
    if (used >= budget) break
    if (used + text.length <= budget) {
      out.push(text)
      used += text.length
      continue
    }
    // Fit a truncated last excerpt if we still have meaningful room.
    const room = budget - used
    if (room >= 120) {
      out.push(`${text.slice(0, room - 1).trimEnd()}…`)
    }
    break
  }
  return out
}

/** True for bare URLs, yes/no, or very short follow-ups that rarely need KB. */
export function isLightFollowUp(queryText: string): boolean {
  const q = queryText.trim()
  if (!q) return true
  if (/^https?:\/\/\S+$/i.test(q)) return true
  if (/^(yes|no|ok|okay|sure|thanks|thank you|yep|nope|hi|hello)\.?$/i.test(q)) {
    return true
  }
  // Short non-question fragments (e.g. "redesign", a URL path) — keep KB
  // for anything that looks like a real question or longer brief.
  if (q.length <= 24 && !/[?]/.test(q) && !/\b(what|how|price|cost|service)/i.test(q)) {
    return true
  }
  return false
}

/**
 * Whether this turn should search / inject knowledge.
 * Website lead-gate before form: never — prompt forbids deep FAQ.
 */
export function shouldRetrieveKnowledge(opts: {
  queryText: string
  /** When false, contact form is still pending on website chat. */
  identityReady?: boolean
}): boolean {
  if (opts.identityReady === false) return false
  if (isLightFollowUp(opts.queryText)) return false
  return true
}

export function defaultKnowledgeMatchCount(): number {
  return KNOWLEDGE_MATCH_COUNT
}
