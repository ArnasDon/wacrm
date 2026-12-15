import type { ChatMessage } from './types'
import { latestUserMessage } from './query'

/**
 * Industry-independent contextual query helpers.
 *
 * Subjects (products, services, topics) are derived from the conversation
 * and account purpose — never from a hardcoded industry/service list.
 * Only follow-up *aspects* (price, duration, availability, …) are generic.
 */

const STOPWORDS = new Set(
  [
    'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'so', 'to', 'of', 'in',
    'on', 'at', 'for', 'from', 'with', 'by', 'as', 'is', 'are', 'was', 'were',
    'be', 'been', 'been', 'am', 'do', 'does', 'did', 'can', 'could', 'would',
    'should', 'will', 'shall', 'may', 'might', 'must', 'i', 'me', 'my', 'we',
    'our', 'you', 'your', 'they', 'them', 'their', 'it', 'its', 'this', 'that',
    'these', 'those', 'what', 'which', 'who', 'whom', 'how', 'when', 'where',
    'why', 'yes', 'no', 'ok', 'okay', 'please', 'thanks', 'thank', 'hi', 'hello',
    'hey', 'just', 'also', 'too', 'very', 'really', 'about', 'into', 'over',
    'under', 'again', 'more', 'some', 'any', 'all', 'not', 'have', 'has', 'had',
    'get', 'got', 'need', 'want', 'looking', 'like', 'know', 'tell', 'help',
    'provide', 'offer', 'offers', 'offering', 'provide', 'provides', 'providing',
    'do', 'you', 'your', 'there', 'here', 'much', 'many', 'lot', 'one', 'ones',
  ].map((w) => w.toLowerCase()),
)

/** Generic follow-up aspect cues (not industry-specific). */
const ASPECT_PATTERNS: { re: RegExp; label: string }[] = [
  {
    re: /\b(price|pricing|cost|costs|fee|fees|budget|quote|quotes|package|packages|rate|rates)\b/i,
    label: 'pricing',
  },
  {
    re: /\b(timeline|how\s+long|duration|delivery|lead\s*time|days|weeks|months)\b/i,
    label: 'duration',
  },
  {
    re: /\b(available|availability|in\s*stock|open|hours|schedule|booking|book)\b/i,
    label: 'availability',
  },
  {
    re: /\b(warranty|guarantee|return|refund|policy|policies)\b/i,
    label: 'warranty',
  },
  {
    re: /\b(where|location|address|near|city|area|branch)\b/i,
    label: 'location',
  },
  {
    re: /\b(compare|comparison|vs\.?|versus|difference|better)\b/i,
    label: 'comparison',
  },
]

const FOLLOW_UP_RE =
  /^(how\s+much|what(?:'s|\s+is|\s+about)|and\s+(?:for|the|what)|also|same|that|this|those|it\b|they\b|price|cost|pricing|budget|fee|timeline|how\s+long|package|packages|available|warranty)\b/i

const PRONOUN_ONLY_RE = /\b(it|that|this|those|they|them|one)\b/i

const ASPECT_TOKEN_RE =
  /^(price|pricing|cost|costs|fee|fees|budget|quote|package|packages|rate|rates|timeline|duration|delivery|available|availability|warranty|guarantee|location|address|compare|comparison)$/i

export type FollowUpAspect =
  | 'pricing'
  | 'duration'
  | 'availability'
  | 'warranty'
  | 'location'
  | 'comparison'
  | null

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^'+|'+$/g, ''))
    .filter((t) => t.length >= 2)
}

function isContentToken(token: string): boolean {
  if (STOPWORDS.has(token)) return false
  if (ASPECT_TOKEN_RE.test(token)) return false
  if (/^\d+$/.test(token)) return false
  return true
}

/**
 * Extract content tokens (noun-like words) from free text.
 * Industry-agnostic: keeps whatever meaningful words the customer used.
 */
export function extractContentTokens(text: string): string[] {
  return tokenize(text).filter(isContentToken)
}

/**
 * Build ranked subject phrases from text (bigrams/trigrams preferred).
 */
export function extractSubjectPhrases(text: string, maxPhrases = 4): string[] {
  const tokens = extractContentTokens(text)
  if (tokens.length === 0) return []

  const phrases: string[] = []
  for (let n = Math.min(4, tokens.length); n >= 2; n--) {
    for (let i = 0; i <= tokens.length - n; i++) {
      phrases.push(tokens.slice(i, i + n).join(' '))
    }
  }
  // Significant unigrams when no multi-word phrase exists.
  if (phrases.length === 0) {
    for (const t of tokens) {
      if (t.length >= 4) phrases.push(t)
    }
  }

  // Prefer longer, earlier phrases; dedupe.
  const seen = new Set<string>()
  const ranked = phrases
    .sort((a, b) => b.length - a.length || a.localeCompare(b))
    .filter((p) => {
      if (seen.has(p)) return false
      // Drop phrases fully contained in a longer kept phrase later — keep first longest.
      for (const s of seen) {
        if (s.includes(p)) return false
      }
      seen.add(p)
      return true
    })

  return ranked.slice(0, maxPhrases)
}

export function detectFollowUpAspect(latest: string): FollowUpAspect {
  for (const a of ASPECT_PATTERNS) {
    if (a.re.test(latest)) return a.label as FollowUpAspect
  }
  return null
}

/**
 * True when the latest customer turn likely depends on earlier context
 * (e.g. "How much does it cost?" after discussing a product/service).
 */
export function isContextDependentFollowUp(latest: string): boolean {
  const q = latest.trim()
  if (!q) return false
  if (FOLLOW_UP_RE.test(q)) return true

  const content = extractContentTokens(q)
  const aspect = detectFollowUpAspect(q)

  if (q.length <= 60 && PRONOUN_ONLY_RE.test(q) && content.length === 0) {
    return true
  }
  // Bare aspect ask with little/no subject noun of its own.
  if (aspect && content.length === 0) return true
  if (aspect && content.length <= 1 && q.length <= 80) {
    // e.g. "pricing?" or "cost for that" — still a follow-up.
    if (!extractSubjectPhrases(q).some((p) => p.split(' ').length >= 2)) {
      return true
    }
  }
  return false
}

/** Standalone FAQ-style ask that can safely use the $0 direct FAQ path. */
export function isStandaloneFaqQuery(latest: string): boolean {
  const q = latest.trim()
  if (!q || q.length < 12) return false
  if (isContextDependentFollowUp(q)) return false
  if (/^(hi|hello|hey|thanks|thank you|ok|okay|yes|no)\b/i.test(q)) return false
  // Must name some subject of its own.
  if (extractContentTokens(q).length === 0) return false
  return true
}

/**
 * Infer the current conversation subject from purpose + recent turns.
 * No industry allow-list — subjects come from the customer's own words.
 */
export function inferConversationSubject(
  messages: ChatMessage[],
  opts?: { purpose?: string | null; businessContext?: string | null },
): string | null {
  if (opts?.purpose?.trim()) {
    const fromPurpose = extractSubjectPhrases(opts.purpose.trim(), 2)
    if (fromPurpose[0]) return fromPurpose[0]
    if (opts.purpose.trim().length <= 80) return opts.purpose.trim()
  }

  const candidates: { phrase: string; score: number }[] = []
  let skippedLatestUser = false
  let age = 0

  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (!skippedLatestUser && m.role === 'user') {
      skippedLatestUser = true
      // If the current message already names a subject, prefer it.
      const own = extractSubjectPhrases(m.content, 2)
      if (own[0] && !isContextDependentFollowUp(m.content)) {
        return own[0]
      }
      continue
    }

    const phrases = extractSubjectPhrases(m.content, 3)
    const roleBoost = m.role === 'user' ? 3 : 1
    for (const p of phrases) {
      candidates.push({
        phrase: p,
        score: roleBoost * (p.split(' ').length + 1) - age * 0.15,
      })
    }
    age += 1
    if (age > 12) break
  }

  if (candidates.length === 0 && opts?.businessContext?.trim()) {
    const fromBiz = extractSubjectPhrases(opts.businessContext, 2)
    if (fromBiz[0]) return fromBiz[0]
  }

  if (candidates.length === 0) return null
  candidates.sort((a, b) => b.score - a.score)
  return candidates[0].phrase
}

/** @deprecated Use inferConversationSubject — kept as alias for callers/tests. */
export function inferConversationTopic(
  messages: ChatMessage[],
  opts?: { purpose?: string | null; businessContext?: string | null },
): string | null {
  return inferConversationSubject(messages, opts)
}

/**
 * True when the latest user message introduces a distinct subject vs prior topic.
 */
export function detectTopicChange(
  messages: ChatMessage[],
  opts?: { purpose?: string | null },
): boolean {
  const latest = latestUserMessage(messages).trim()
  if (!latest || isContextDependentFollowUp(latest)) return false

  const latestPhrases = extractSubjectPhrases(latest, 3)
  if (latestPhrases.length === 0) return false

  const prior = messages.slice(0, -1)
  const priorSubject = inferConversationSubject(prior, opts)
  if (!priorSubject) return false

  const priorTokens = new Set(extractContentTokens(priorSubject))
  const overlap = latestPhrases.some((p) =>
    extractContentTokens(p).some((t) => priorTokens.has(t)),
  )
  return !overlap
}

/**
 * Build a KB search query from latest message + dynamically inferred subject.
 * No extra LLM call — pure heuristics.
 *
 * Example: dental implants discussed + "How much does it cost?"
 *       → "dental implants pricing How much does it cost?"
 */
export function buildContextualSearchQuery(
  messages: ChatMessage[],
  opts?: { purpose?: string | null; businessContext?: string | null },
): string {
  const latest = latestUserMessage(messages).trim()
  if (!latest) return ''

  const topicChanged = detectTopicChange(messages, opts)
  const subject = topicChanged
    ? extractSubjectPhrases(latest, 1)[0] ?? inferConversationSubject(messages, opts)
    : inferConversationSubject(messages, opts)

  if (!subject) return latest

  if (!isContextDependentFollowUp(latest)) {
    if (latest.length < 40 && extractSubjectPhrases(latest).length === 0) {
      return `${subject} ${latest}`
    }
    return latest
  }

  const aspect = detectFollowUpAspect(latest)
  if (aspect === 'pricing') return `${subject} pricing ${latest}`
  if (aspect === 'duration') return `${subject} duration timeline ${latest}`
  if (aspect === 'availability') return `${subject} availability ${latest}`
  if (aspect === 'warranty') return `${subject} warranty policy ${latest}`
  if (aspect === 'location') return `${subject} location ${latest}`
  if (aspect === 'comparison') return `${subject} comparison ${latest}`
  return `${subject} ${latest}`
}

/**
 * Alternate search strings for FTS top-up (subject+aspect, subject, latest).
 * Deduped; empty strings omitted.
 */
export function buildSearchVariants(
  messages: ChatMessage[],
  opts?: { purpose?: string | null; businessContext?: string | null },
): string[] {
  const latest = latestUserMessage(messages).trim()
  const primary = buildContextualSearchQuery(messages, opts)
  const subject = inferConversationSubject(messages, opts)
  const aspect = detectFollowUpAspect(latest)
  const variants = [primary]
  if (subject && aspect) variants.push(`${subject} ${aspect}`)
  if (subject) variants.push(subject)
  if (latest && latest !== primary) variants.push(latest)

  const seen = new Set<string>()
  return variants
    .map((v) => v.trim())
    .filter((v) => {
      if (!v) return false
      const key = v.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
}

/**
 * Lightweight relevance: FAQ paragraph should share content tokens with the query.
 * Length alone is not treated as a strong match.
 */
export function faqLooksRelevant(query: string, paragraph: string): boolean {
  const qTokens = new Set(extractContentTokens(query))
  if (qTokens.size === 0) return false
  const pTokens = extractContentTokens(paragraph)
  if (pTokens.length === 0) return false
  let hits = 0
  for (const t of pTokens) {
    if (qTokens.has(t)) hits += 1
  }
  // At least one shared content token, or ~20% overlap for richer queries.
  if (hits >= 1 && qTokens.size <= 3) return true
  return hits / qTokens.size >= 0.2
}
