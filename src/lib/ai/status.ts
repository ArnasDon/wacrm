import type { SupabaseClient } from '@supabase/supabase-js'

// ============================================================
// Why the assistant will, or will not, answer the next customer message.
//
// One answer for the inbox, the automation editor and the auto-reply bot,
// so the screen never claims something the bot does not do. The order of
// the checks in `describeAiStatus` is the order the bot applies them.
// ============================================================

/**
 * - `active`     the next customer message gets an automatic reply.
 * - `inhibited`  the AI is on, but something in the account keeps it quiet
 *                in every chat (an active message automation).
 * - `paused`     the AI is quiet in this chat only.
 * - `off`        the account does not use automatic replies.
 */
export type AiState = 'active' | 'inhibited' | 'paused' | 'off'

export type AiPauseReason =
  | 'commercial_closed' | 'inactive' | 'reply_limit' | 'technical' | 'manual'
  | 'medical' | 'complaint' | 'human_requested' | 'needs_human' | 'legacy'

export type AiStatusReason =
  | 'not_configured' | 'disabled' | 'auto_reply_disabled' // off
  | 'automation_active' // inhibited
  | 'assigned' | AiPauseReason // paused

/** Contract of `GET /api/ai/status`. `state`, `reason` and `source` always come. */
export interface AiStatus {
  state: AiState
  /** Null only when `state` is `active`. */
  reason: AiStatusReason | null
  /** What has to change for the AI to answer again. */
  source: 'account' | 'automation' | 'conversation' | null
  /** The automation that silences the AI, also when the chat is paused too. */
  automation: { id: string; name: string } | null
  /** From this moment a new customer message ends the pause by itself.
   *  Null when only the team can end it. */
  resumesAt: string | null
  /** What happened with the latest message the bot looked at in this chat. */
  last: { outcome: string | null; reason: string | null; errorCode: string | null; at: string } | null
}

/** Mirrors `begin_ai_reply`. */
export const TECHNICAL_PAUSE_MINUTES = 15

export const AI_STATUS_CONVERSATION_COLUMNS =
  'id, assigned_agent_id, ai_autoreply_disabled, ai_pause_reason, ai_paused_at, ai_last_inbound_at' as const

export interface AiStatusConversation {
  id: string
  assigned_agent_id: string | null
  ai_autoreply_disabled: boolean | null
  ai_pause_reason: AiPauseReason | null
  ai_paused_at: string | null
  ai_last_inbound_at: string | null
}

interface AccountAi {
  is_active: boolean
  auto_reply_enabled: boolean
  api_key: string | null
  auto_reply_unlimited: boolean
  auto_reply_reset_hours: number
  auto_reply_resume_idle: boolean
}

/**
 * The account rule: an active automation that answers messages keeps the AI
 * quiet in every chat, so a customer never gets two answers.
 */
export async function findAutoResponder(
  db: SupabaseClient, accountId: string,
): Promise<{ id: string; name: string } | null> {
  const { data, error } = await db.from('automations')
    .select('id, name').eq('account_id', accountId).eq('is_active', true)
    .in('trigger_type', ['new_message_received', 'keyword_match']).limit(1)
  if (error) throw error
  return data?.[0] ?? null
}

/** Without a conversation, describes the account as a whole. */
export async function readAiStatus(
  db: SupabaseClient, accountId: string, conversation?: AiStatusConversation,
): Promise<AiStatus> {
  const [{ data: config, error }, automation, last] = await Promise.all([
    db.from('ai_configs')
      .select('is_active, auto_reply_enabled, api_key, auto_reply_unlimited, auto_reply_reset_hours, auto_reply_resume_idle')
      .eq('account_id', accountId).maybeSingle<AccountAi>(),
    findAutoResponder(db, accountId),
    conversation ? readLastOutcome(db, accountId, conversation.id) : null,
  ])
  if (error) throw error
  return { ...describeAiStatus(config, automation, conversation), last }
}

async function readLastOutcome(
  db: SupabaseClient, accountId: string, conversationId: string,
): Promise<AiStatus['last']> {
  const { data, error } = await db.from('ai_reply_dispatches')
    .select('outcome, reason, error_code, created_at')
    .eq('account_id', accountId).eq('conversation_id', conversationId)
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw error
  return data && { outcome: data.outcome, reason: data.reason, errorCode: data.error_code, at: data.created_at }
}

export function describeAiStatus(
  config: AccountAi | null,
  automation: AiStatus['automation'],
  conversation?: AiStatusConversation,
): Omit<AiStatus, 'last'> {
  const status = (
    state: AiState, reason: AiStatusReason | null, source: AiStatus['source'], resumesAt: string | null = null,
  ) => ({ state, reason, source, automation, resumesAt })

  if (!config?.api_key) return status('off', 'not_configured', 'account')
  if (!config.is_active) return status('off', 'disabled', 'account')
  if (!config.auto_reply_enabled) return status('off', 'auto_reply_disabled', 'account')
  // The chat's own reason goes first: it is the one the team acts on here.
  if (conversation?.assigned_agent_id) return status('paused', 'assigned', 'conversation')
  if (conversation?.ai_autoreply_disabled) {
    return status('paused', conversation.ai_pause_reason ?? 'legacy', 'conversation', resumesAt(config, conversation))
  }
  if (automation) return status('inhibited', 'automation_active', 'automation')
  return status('active', null, null)
}

function resumesAt(config: AccountAi, conversation: AiStatusConversation): string | null {
  const later = (from: string | null, hours: number) =>
    from ? new Date(new Date(from).getTime() + hours * 3_600_000).toISOString() : null
  const pausedAt = conversation.ai_paused_at
  const renewsAt = later(conversation.ai_last_inbound_at, config.auto_reply_reset_hours)
  switch (conversation.ai_pause_reason) {
    case 'commercial_closed':
      return later(pausedAt, 0)
    case 'inactive':
      return config.auto_reply_resume_idle ? later(pausedAt, 0) : null
    case 'technical':
      return config.auto_reply_resume_idle ? later(pausedAt, TECHNICAL_PAUSE_MINUTES / 60) ?? renewsAt : null
    case 'reply_limit':
      return config.auto_reply_unlimited ? later(pausedAt, 0) : renewsAt
    default:
      return null
  }
}
