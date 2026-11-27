import type { DashboardOverview } from './overview'

/**
 * "Needs attention" cards on the Today screen. Pure: turns overview counts
 * into a short list, worst first, each with one action. Empty when all is
 * well, so the UI can show "nothing needs you".
 */
export type AttentionTone = 'critical' | 'serious' | 'warning'

export type AttentionItem =
  | { id: 'failed'; tone: 'critical'; count: number; reason: string | null; action: 'openFailed' }
  | { id: 'closing'; tone: 'serious'; count: number; href: string }
  | { id: 'unassigned'; tone: 'warning'; count: number; href: string }
  | { id: 'flow'; tone: 'critical'; count: number; name: string; href: string }
  | { id: 'automations'; tone: 'serious'; count: number; href: string }
  | { id: 'templates'; tone: 'warning'; count: number; href: string }

const RANK: Record<AttentionTone, number> = { critical: 0, serious: 1, warning: 2 }

export function buildAttentionItems(data: DashboardOverview): AttentionItem[] {
  const a = data.attention
  const c = data.campaigns
  const items: AttentionItem[] = []

  if (a.failed > 0) {
    items.push({
      id: 'failed',
      tone: 'critical',
      count: a.failed,
      reason: a.failedMessages.find((m) => m.errorTitle)?.errorTitle ?? null,
      action: 'openFailed',
    })
  }
  if (c.topFailingFlow && c.topFailingFlow.failed > 0) {
    items.push({
      id: 'flow',
      tone: 'critical',
      count: c.topFailingFlow.failed,
      name: c.topFailingFlow.name,
      href: `/flows/${c.topFailingFlow.id}`,
    })
  }
  if (a.windowsClosing > 0) {
    items.push({ id: 'closing', tone: 'serious', count: a.windowsClosing, href: '/inbox?filter=expiring' })
  }
  if (c.automationFailed > 0) {
    items.push({ id: 'automations', tone: 'serious', count: c.automationFailed, href: '/automations' })
  }
  if (a.unassigned > 0) {
    items.push({ id: 'unassigned', tone: 'warning', count: a.unassigned, href: '/inbox?filter=unassigned' })
  }
  if (c.templatesRejected > 0) {
    items.push({ id: 'templates', tone: 'warning', count: c.templatesRejected, href: '/settings?tab=templates' })
  }

  // Stable sort keeps insertion order inside a tone.
  return items.sort((x, y) => RANK[x.tone] - RANK[y.tone])
}

/** Percent change, or null when there is no previous value to compare with. */
export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null
  return ((current - previous) / previous) * 100
}
