import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllPages, fetchPagesUpTo } from '@/lib/supabase/paged-query'

export interface SimpleData {
  timezone: string; waiting: number; oldestWaitingSince: string | null; handoffs: number | null
  todayMessages: number; todayBot: number
  days: { day: string; messages: number; bot: number }[]; hours: number[]
}

interface ConversationRow {
  last_inbound_at: string | null
  last_reply_at: string | null
}
interface MessageRow {
  created_at: string
  sender_type: string
  ai_generated: boolean
  status: string | null
}

// Temporary read-only fallback for installations that have not run migration 076.
// UTC matches the SQL fallback when no account timezone has been configured.
export async function loadLegacySimpleDashboard(db: SupabaseClient, accountId: string, now = new Date()): Promise<SimpleData> {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const dayMs = 86400000
  const start = new Date(today - 6 * dayMs).toISOString()
  const [conversations, messages, handoff] = await Promise.all([
    fetchAllPages<ConversationRow>((from, to) => db.from('conversations')
      .select('last_inbound_at,last_reply_at').eq('account_id', accountId)
      .neq('status', 'closed').not('last_inbound_at', 'is', null)
      .order('id').range(from, to)),
    fetchPagesUpTo<MessageRow>((from, to) => db.from('messages')
      .select('created_at,sender_type,ai_generated,status,conversations!inner(account_id)')
      .eq('conversations.account_id', accountId).gte('created_at', start)
      .lt('created_at', new Date(today + dayMs).toISOString())
      .order('created_at').order('id').range(from, to), 50001),
    db.from('conversations').select('id', { count: 'exact', head: true })
      .eq('account_id', accountId).eq('handoff_pending', true).is('assigned_agent_id', null),
  ])
  if (messages.length > 50000) throw new Error('Dashboard requires migration 076 for this message volume')
  const waiting = conversations.filter(c => c.last_inbound_at &&
    (!c.last_reply_at || Date.parse(c.last_reply_at) < Date.parse(c.last_inbound_at)))
  const days = Array.from({ length: 7 }, (_, i) => ({
    day: new Date(today + (i - 6) * dayMs).toISOString().slice(0, 10), messages: 0, bot: 0,
  }))
  const hours = Array<number>(24).fill(0)
  for (const m of messages) {
    if (m.status === 'failed') continue
    const at = new Date(m.created_at)
    const index = Math.floor((at.getTime() - (today - 6 * dayMs)) / dayMs)
    if (index < 0 || index >= 7) continue
    days[index].messages++
    if (m.ai_generated) days[index].bot++
    if (m.sender_type === 'customer') hours[at.getUTCHours()]++
  }
  return { timezone: 'UTC', waiting: waiting.length,
    oldestWaitingSince: waiting.reduce<string | null>((oldest, c) =>
      !oldest || (c.last_inbound_at && c.last_inbound_at < oldest) ? c.last_inbound_at : oldest, null),
    handoffs: handoff.error ? null : (handoff.count ?? 0),
    todayMessages: days[6].messages, todayBot: days[6].bot, days, hours }
}
