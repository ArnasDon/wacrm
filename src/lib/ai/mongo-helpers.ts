import {
  getAiConfig,
  matchAiKnowledgeLexical,
  replaceKnowledgeDocumentChunks,
} from '@/lib/db/repositories/ai.repo'
import { listMessages } from '@/lib/db/repositories/inbox.repo'
import { decrypt } from '@/lib/whatsapp/encryption'
import { chunkText } from './chunk'
import { embedTexts } from './embeddings'
import type { AiConfig, ChatMessage } from './types'

const DEFAULT_CONTEXT_LIMIT = 20

export async function loadDecryptedAiConfig(
  accountId: string,
  opts: { requireActive?: boolean } = {},
): Promise<AiConfig | null> {
  const row = await getAiConfig(accountId)
  if (!row) return null
  if (opts.requireActive !== false && !row.is_active) return null

  const apiKey = decrypt(row.api_key)
  let embeddingsApiKey: string | null = null
  if (row.embeddings_api_key) {
    try {
      embeddingsApiKey = decrypt(row.embeddings_api_key)
    } catch {
      embeddingsApiKey = null
    }
  }

  return {
    provider: row.provider,
    model: row.model,
    apiKey,
    baseUrl: row.base_url,
    systemPrompt: row.system_prompt,
    isActive: row.is_active,
    autoReplyEnabled: row.auto_reply_enabled,
    autoReplyMaxPerConversation: row.auto_reply_max_per_conversation,
    handoffAgentId: row.handoff_agent_id,
    embeddingsApiKey,
  }
}

export async function loadDecryptedEmbeddingsKey(
  accountId: string,
): Promise<{ key: string | null; corrupt: boolean }> {
  const row = await getAiConfig(accountId)
  if (!row?.embeddings_api_key) return { key: null, corrupt: false }
  try {
    return { key: decrypt(row.embeddings_api_key), corrupt: false }
  } catch {
    return { key: null, corrupt: true }
  }
}

export async function reindexKnowledgeDocument(
  accountId: string,
  embeddingsApiKey: string | null,
  documentId: string,
  content: string,
): Promise<{ keywordOnly: boolean; embedError: unknown }> {
  const chunks = chunkText(content)
  let embeddings: (number[] | null)[] = chunks.map(() => null)
  let keywordOnly = false
  let embedError: unknown = null

  if (embeddingsApiKey && chunks.length > 0) {
    try {
      embeddings = await embedTexts(embeddingsApiKey, chunks)
    } catch (err) {
      keywordOnly = true
      embedError = err
    }
  }

  await replaceKnowledgeDocumentChunks(
    accountId,
    documentId,
    chunks.map((c, idx) => ({ content: c, embedding: embeddings[idx] ?? null })),
  )
  return { keywordOnly, embedError }
}

/**
 * Retrieves relevant knowledge snippets for the account using MongoDB lexical
 * `$text` search fallback (Search/Vector Search pipelines in `ai.repo.ts` are
 * used when `mongot`/Atlas indexes are configured).
 */
export async function retrieveAccountKnowledge(
  accountId: string,
  query: string,
  limit = 5,
): Promise<string[]> {
  const trimmed = query.trim()
  if (!trimmed) return []
  try {
    const rows = await matchAiKnowledgeLexical(accountId, trimmed, limit)
    return rows.map((r) => r.content).filter(Boolean)
  } catch (err) {
    console.error('[ai/knowledge] retrieve failed:', err instanceof Error ? err.message : err)
    return []
  }
}

export async function loadConversationChatContext(
  accountId: string,
  conversationId: string,
  limit?: number,
): Promise<ChatMessage[]> {
  const configured = Number(process.env.AI_CONTEXT_MESSAGE_LIMIT ?? DEFAULT_CONTEXT_LIMIT)
  const cap =
    typeof limit === 'number' && Number.isFinite(limit) && limit > 0
      ? limit
      : Number.isFinite(configured) && configured > 0
        ? Math.floor(configured)
        : DEFAULT_CONTEXT_LIMIT

  const rows = await listMessages(accountId, conversationId, { limit: cap })
  const out: ChatMessage[] = []
  for (const m of rows) {
    const text = (m.content_text ?? '').trim()
    if (!text) continue
    out.push({
      role: m.sender_type === 'customer' ? 'user' : 'assistant',
      content: text,
    })
  }
  return out
}
