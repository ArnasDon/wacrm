import type { ChatMessage } from './types'
import { estimateTokenCount } from './token-estimate'

/**
 * Fit conversation messages into an estimated token budget.
 *
 * - Prefer dropping older turns first.
 * - Never drop the latest user message.
 * - If a single kept message (including the latest) is still too large,
 *   truncate it from the start so the ending (current ask) is preserved.
 */
export function fitMessagesToTokenBudget(
  messages: ChatMessage[],
  tokenBudget: number,
): ChatMessage[] {
  if (messages.length === 0) return messages
  if (tokenBudget <= 0) {
    const latest = messages[messages.length - 1]
    return [
      {
        ...latest,
        content: truncateKeepingEnd(latest.content, 200),
      },
    ]
  }

  const total = messages.reduce(
    (sum, m) => sum + estimateTokenCount(m.content),
    0,
  )
  if (total <= tokenBudget) return messages

  // Keep from the end; drop oldest until we fit or only the latest remains.
  let start = 0
  let used = total
  while (start < messages.length - 1 && used > tokenBudget) {
    used -= estimateTokenCount(messages[start].content)
    start += 1
  }

  const kept = messages.slice(start).map((m) => ({ ...m }))

  // Truncate individual oversized messages (oldest first, latest last).
  used = kept.reduce((sum, m) => sum + estimateTokenCount(m.content), 0)
  for (let i = 0; i < kept.length && used > tokenBudget; i++) {
    const isLatest = i === kept.length - 1
    const others = used - estimateTokenCount(kept[i].content)
    // Leave room for the rest; for the latest message always keep a
    // meaningful tail of the current question.
    const minChars = isLatest ? 280 : 120
    const roomTokens = Math.max(
      Math.ceil(minChars / 4),
      tokenBudget - others,
    )
    const maxChars = Math.max(minChars, roomTokens * 4)
    if (kept[i].content.length > maxChars) {
      const before = estimateTokenCount(kept[i].content)
      kept[i] = {
        ...kept[i],
        content: truncateKeepingEnd(kept[i].content, maxChars),
      }
      used = used - before + estimateTokenCount(kept[i].content)
    }
  }

  return kept
}

function truncateKeepingEnd(text: string, maxChars: number): string {
  const t = text.trim()
  if (t.length <= maxChars) return t
  return `…${t.slice(-(maxChars - 1)).trimStart()}`
}
