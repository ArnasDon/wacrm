import type { SupabaseClient } from '@supabase/supabase-js'

const MAX_MESSAGE_LEN = 4000

export function sanitizeVisitorText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.replace(/\0/g, '').trim()
  if (!trimmed) return null
  if (trimmed.length > MAX_MESSAGE_LEN) return null
  return trimmed
}

export async function listConversationMessages(
  db: SupabaseClient,
  conversationId: string,
  opts?: { after?: string | null; since?: string | null; limit?: number },
) {
  const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 100)
  let q = db
    .from('messages')
    .select(
      'id, conversation_id, sender_type, content_type, content_text, status, created_at, ai_generated, interactive_payload',
    )
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true })
    .limit(limit)

  // Privacy: website widget only sees messages from this visitor session
  // window, even if the CRM conversation holds older history after a merge.
  if (opts?.since) {
    q = q.gte('created_at', opts.since)
  }

  if (opts?.after) {
    q = q.gt('created_at', opts.after)
  }

  const { data, error } = await q
  if (error) throw new Error(error.message)
  return data ?? []
}

export async function insertVisitorMessage(
  db: SupabaseClient,
  opts: {
    conversationId: string
    accountId: string
    text: string
  },
) {
  const { data: message, error } = await db
    .from('messages')
    .insert({
      conversation_id: opts.conversationId,
      sender_type: 'customer',
      content_type: 'text',
      content_text: opts.text,
      status: 'sent',
    })
    .select(
      'id, conversation_id, sender_type, content_type, content_text, status, created_at, ai_generated',
    )
    .single()

  if (error || !message) {
    throw new Error(error?.message || 'Failed to insert message')
  }

  // Bump unread with a read-modify (no dedicated RPC for website yet).
  const { data: conv } = await db
    .from('conversations')
    .select('unread_count')
    .eq('id', opts.conversationId)
    .maybeSingle()

  await db
    .from('conversations')
    .update({
      unread_count: (conv?.unread_count ?? 0) + 1,
      last_message_text: opts.text,
      last_message_at: new Date().toISOString(),
      last_inbound_at: new Date().toISOString(),
      status: 'open',
      updated_at: new Date().toISOString(),
    })
    .eq('id', opts.conversationId)
    .eq('account_id', opts.accountId)

  return message
}

export async function insertAgentWebsiteMessage(
  db: SupabaseClient,
  opts: {
    conversationId: string
    accountId: string
    senderId?: string | null
    text: string
    replyToMessageId?: string | null
  },
) {
  const { data: message, error } = await db
    .from('messages')
    .insert({
      conversation_id: opts.conversationId,
      sender_type: 'agent',
      sender_id: opts.senderId || null,
      content_type: 'text',
      content_text: opts.text,
      status: 'sent',
      reply_to_message_id: opts.replyToMessageId || null,
    })
    .select()
    .single()

  if (error || !message) {
    throw new Error(error?.message || 'Failed to save agent message')
  }

  await db
    .from('conversations')
    .update({
      last_message_text: opts.text,
      last_message_at: new Date().toISOString(),
      last_reply_at: new Date().toISOString(),
      unread_count: 0,
      // Human takeover — pause AI on this thread (same as WA path).
      ai_autoreply_disabled: true,
      updated_at: new Date().toISOString(),
    })
    .eq('id', opts.conversationId)
    .eq('account_id', opts.accountId)

  return message
}
