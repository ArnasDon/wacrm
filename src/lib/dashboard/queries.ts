import { groupInboundMessages } from './activity-grouping'
import type { ActivityItem } from './types'
import { getT } from '@/lib/i18n/translate'

const BROADCAST_STATUS_KEYS = new Set(['draft', 'scheduled', 'sending', 'sent', 'failed'])

interface ActivityFeedResponse {
  messages: Array<{
    id: string
    conversation_id: string
    created_at: string
    contact_name: string | null
    contact_phone: string | null
  }>
  contacts: Array<{ id: string; name: string | null; phone: string; created_at: string }>
  deals: Array<{ id: string; title: string; stage_name: string | null; updated_at: string }>
  broadcasts: Array<{
    id: string
    name: string
    status: string
    total_recipients: number
    created_at: string
  }>
  automation_logs: Array<{
    id: string
    trigger_event: string
    status: string
    created_at: string
    automation_name: string | null
    contact_name: string | null
    contact_phone: string | null
  }>
}

export async function loadActivity(limit = 20): Promise<ActivityItem[]> {
  const res = await fetch(`/api/dashboard/activity?limit=${encodeURIComponent(String(limit))}`)
  if (!res.ok) {
    throw new Error(`Dashboard activity failed (HTTP ${res.status})`)
  }
  const data = (await res.json()) as ActivityFeedResponse

  const items: ActivityItem[] = []
  const t = getT('Dashboard.activityFeed.items')

  const grouped = groupInboundMessages(
    (data.messages ?? []).map((m) => ({
      id: m.id,
      conversationId: m.conversation_id,
      who: m.contact_name || m.contact_phone || t('unknown'),
      at: m.created_at,
    })),
  )

  for (const g of grouped) {
    items.push({
      id: `msg-${g.id}`,
      kind: 'message',
      text: g.count > 1 ? t('newMessages', { who: g.who, count: g.count }) : t('newMessage', { who: g.who }),
      at: g.at,
      href: `/inbox?c=${g.conversationId}`,
    })
  }

  for (const c of data.contacts ?? []) {
    items.push({
      id: `contact-${c.id}`,
      kind: 'contact',
      text: t('newContact', { name: c.name || c.phone }),
      at: c.created_at,
      href: '/contacts',
    })
  }

  for (const d of data.deals ?? []) {
    items.push({
      id: `deal-${d.id}`,
      kind: 'deal',
      text: d.stage_name
        ? t('dealInStage', { title: d.title, stage: d.stage_name })
        : t('dealUpdated', { title: d.title }),
      at: d.updated_at,
      href: '/pipelines',
    })
  }

  for (const b of data.broadcasts ?? []) {
    const count = String(b.total_recipients)
    const status = BROADCAST_STATUS_KEYS.has(b.status)
      ? t(`broadcastStatusNames.${b.status}`)
      : b.status
    items.push({
      id: `broadcast-${b.id}`,
      kind: 'broadcast',
      text:
        b.status === 'sent'
          ? t('broadcastSent', { name: b.name, count })
          : t('broadcastStatus', { name: b.name, status, count }),
      at: b.created_at,
      href: '/broadcasts',
    })
  }

  for (const l of data.automation_logs ?? []) {
    const who = l.contact_name || l.contact_phone || t('aContact')
    const autoName = l.automation_name || t('automationFallback')
    items.push({
      id: `auto-${l.id}`,
      kind: 'automation',
      text: t(l.status === 'failed' ? 'automationFailed' : 'automationTriggered', { name: autoName, who }),
      at: l.created_at,
    })
  }

  return items
    .sort((a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : 0))
    .slice(0, limit)
}
