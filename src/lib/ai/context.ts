import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatMessage } from './types'
import { aiContextMessageLimit } from './defaults'
import { assertConversationInAccount } from '@/lib/whatsapp/conversation-scope'

interface DbMessage {
  sender_type: 'customer' | 'agent' | 'bot'
  content_text: string | null
}

/**
 * Fetch the last N text messages of a conversation and map them to the
 * provider-neutral chat shape. Customer messages become `user`; agent
 * and bot messages become `assistant`. Non-text messages (media,
 * templates, interactive) are excluded — they carry no text to model.
 *
 * Ordered oldest-first (chronological) so the transcript reads
 * naturally and the most recent customer message lands last.
 *
 * When `accountId` is provided, verifies the conversation belongs to
 * that account before reading (required for service-role callers).
 */
export async function buildConversationContext(
  db: SupabaseClient,
  conversationId: string,
  limit: number = aiContextMessageLimit(),
  accountId?: string,
): Promise<ChatMessage[]> {
  if (accountId) {
    await assertConversationInAccount(db, conversationId, accountId)
  }

  const { data, error } = await db
    .from('messages')
    .select('sender_type, content_text')
    .eq('conversation_id', conversationId)
    .eq('content_type', 'text')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error

  const rows = ((data ?? []) as DbMessage[]).reverse()
  return rows
    .filter((m) => m.content_text && m.content_text.trim())
    .map((m) => {
      const text = m.content_text!.trim()
      // Preserve who spoke: both bot and human map to assistant for the
      // model API, but labels keep them distinguishable in-context.
      if (m.sender_type === 'customer') {
        return { role: 'user' as const, content: text }
      }
      if (m.sender_type === 'agent') {
        return { role: 'assistant' as const, content: `[Human agent] ${text}` }
      }
      return { role: 'assistant' as const, content: text }
    })
}
