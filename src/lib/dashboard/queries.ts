import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  ActivityItem,
  ConversationsSeriesPoint,
  MetricsBundle,
  OpenDealsTotal,
  PipelineDonutData,
  ResponseTimeSummary,
} from './types'

// ------------------------------------------------------------
// The figures are added up in the database (migration 084): the API hands out
// at most 1,000 rows, and says nothing when there were more. Those functions
// run with the caller's permissions, and cut the days at the account's time
// zone. Only the activity feed reads rows, a handful from each table.
// ------------------------------------------------------------

type DB = SupabaseClient

/** A failed read must not pass for a zero. */
async function report<T>(db: DB, name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args)
  if (error) throw error
  if (data == null) throw new Error(`The server did not return ${name}`)
  return data as T
}

// --- 1. Metric cards ---------------------------------------------------

interface MetricsRow {
  open_conversations: number
  new_conversations_today: number
  new_conversations_yesterday: number
  contacts_today: number
  contacts_yesterday: number
  messages_today: number
  messages_yesterday: number
  open_deals: OpenDealsTotal[]
}

export async function loadMetrics(db: DB): Promise<MetricsBundle> {
  const row = await report<MetricsRow>(db, 'dashboard_metrics')
  return {
    activeConversations: {
      current: row.open_conversations,
      // "vs yesterday" on a current-state count has no clean answer
      // without snapshots — we show the delta in NEW open conversations
      // today vs yesterday. That's the business-meaningful daily signal.
      previous: row.new_conversations_today - row.new_conversations_yesterday,
    },
    newContactsToday: { current: row.contacts_today, previous: row.contacts_yesterday },
    openDeals: row.open_deals,
    openDealsCount: row.open_deals.reduce((sum, { deals }) => sum + deals, 0),
    messagesSentToday: { current: row.messages_today, previous: row.messages_yesterday },
  }
}

// --- 2. Conversations over time ---------------------------------------

export async function loadConversationsSeries(
  db: DB,
  rangeDays: number,
): Promise<ConversationsSeriesPoint[]> {
  return report<ConversationsSeriesPoint[]>(db, 'dashboard_message_series', { p_days: rangeDays })
}

// --- 3. Pipeline donut -------------------------------------------------

interface StageRow {
  id: string
  name: string
  color: string | null
  currency: string
  deals: number
  value: number
}

/** Only stages with open deals, in order, one ring per currency. */
export async function loadPipelineDonut(db: DB): Promise<PipelineDonutData> {
  const rows = await report<StageRow[]>(db, 'dashboard_open_deals')
  const rings = new Map<string, PipelineDonutData['rings'][number]>()
  for (const row of rows) {
    const ring = rings.get(row.currency) ?? { currency: row.currency, totalValue: 0, stages: [] }
    ring.totalValue += row.value
    ring.stages.push({
      id: row.id,
      name: row.name,
      color: row.color || '#64748b',
      dealCount: row.deals,
      totalValue: row.value,
    })
    rings.set(row.currency, ring)
  }
  return { rings: [...rings.values()] }
}

// --- 4. Response time by day of week ----------------------------------

interface ResponseTimeRow {
  days: { dow: number; minutes: number | null; samples: number }[]
  this_week: number | null
  last_week: number | null
}

export async function loadResponseTime(db: DB): Promise<ResponseTimeSummary> {
  const row = await report<ResponseTimeRow>(db, 'dashboard_response_time')
  return {
    buckets: row.days.map(({ dow, minutes, samples }) => ({ dow, avgMinutes: minutes, samples })),
    thisWeekAvg: row.this_week,
    lastWeekAvg: row.last_week,
  }
}

// --- 5. Activity feed --------------------------------------------------

export async function loadActivity(db: DB, limit = 20): Promise<ActivityItem[]> {
  // Pull ~10 from each source (plenty of headroom after merge-sort),
  // then interleave by timestamp. The individual per-table limits
  // keep the payload small; the final limit is enforced after sort.
  const [msgs, contacts, deals, broadcasts, autoLogs] = await Promise.all([
    db
      .from('messages')
      .select('id, content_text, sender_type, created_at, conversation_id, conversations(contact_id, contacts(name, phone))')
      .eq('sender_type', 'customer')
      .order('created_at', { ascending: false })
      .limit(10),
    db
      .from('contacts')
      .select('id, name, phone, created_at')
      .order('created_at', { ascending: false })
      .limit(10),
    db
      .from('deals')
      .select('id, title, updated_at, stage:pipeline_stages(name)')
      .order('updated_at', { ascending: false })
      .limit(10),
    db
      .from('broadcasts')
      .select('id, name, status, total_recipients, created_at')
      .order('created_at', { ascending: false })
      .limit(5),
    db
      .from('automation_logs')
      .select('id, trigger_event, status, created_at, automation:automations(name), contact:contacts(name, phone)')
      .order('created_at', { ascending: false })
      .limit(10),
  ])

  for (const { error } of [msgs, contacts, deals, broadcasts, autoLogs]) if (error) throw error

  const items: ActivityItem[] = []

  // PostgREST returns nested selections as arrays by default, even when
  // the foreign key is 1:1. We normalise by taking [0] on each level.
  for (const m of (msgs.data ?? []) as unknown as Array<{
    id: string
    content_text: string | null
    created_at: string
    conversation_id: string
    conversations:
      | { contact_id: string | null; contacts: { name: string | null; phone: string }[] | { name: string | null; phone: string } | null }[]
      | { contact_id: string | null; contacts: { name: string | null; phone: string }[] | { name: string | null; phone: string } | null }
      | null
  }>) {
    const conv = Array.isArray(m.conversations) ? m.conversations[0] : m.conversations
    const contact = Array.isArray(conv?.contacts) ? conv?.contacts[0] : conv?.contacts
    items.push({
      id: `msg-${m.id}`,
      kind: 'message',
      text: 'message',
      values: { who: contact?.name || contact?.phone || null },
      at: m.created_at,
      href: `/inbox/${m.conversation_id}`,
    })
  }

  for (const c of (contacts.data ?? []) as Array<{ id: string; name: string | null; phone: string; created_at: string }>) {
    items.push({
      id: `contact-${c.id}`,
      kind: 'contact',
      text: 'contact',
      values: { who: c.name || c.phone || null },
      at: c.created_at,
      href: '/contacts',
    })
  }

  for (const d of (deals.data ?? []) as unknown as Array<{
    id: string
    title: string
    updated_at: string
    stage: { name: string }[] | { name: string } | null
  }>) {
    const stage = Array.isArray(d.stage) ? d.stage[0] : d.stage
    items.push({
      id: `deal-${d.id}`,
      kind: 'deal',
      text: stage?.name ? 'dealInStage' : 'deal',
      values: { title: d.title, stage: stage?.name ?? null },
      at: d.updated_at,
      href: '/pipelines',
    })
  }

  for (const b of (broadcasts.data ?? []) as Array<{
    id: string
    name: string
    status: string
    total_recipients: number
    created_at: string
  }>) {
    items.push({
      id: `broadcast-${b.id}`,
      kind: 'broadcast',
      text: 'broadcast',
      values: { name: b.name, status: b.status, count: b.total_recipients },
      at: b.created_at,
      href: '/broadcasts',
    })
  }

  for (const l of (autoLogs.data ?? []) as unknown as Array<{
    id: string
    trigger_event: string
    status: string
    created_at: string
    automation: { name: string }[] | { name: string } | null
    contact: { name: string | null; phone: string }[] | { name: string | null; phone: string } | null
  }>) {
    const automation = Array.isArray(l.automation) ? l.automation[0] : l.automation
    const contact = Array.isArray(l.contact) ? l.contact[0] : l.contact
    items.push({
      id: `auto-${l.id}`,
      kind: 'automation',
      text: l.status === 'failed' ? 'automationFailed' : 'automation',
      values: { name: automation?.name || null, who: contact?.name || contact?.phone || null },
      at: l.created_at,
    })
  }

  return items
    .sort((a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : 0))
    .slice(0, limit)
}
