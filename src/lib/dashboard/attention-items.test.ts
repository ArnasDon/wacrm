import { describe, expect, it } from 'vitest'
import type { DashboardOverview } from './overview'
import { buildAttentionItems, percentChange } from './attention-items'

function overview(patch: {
  attention?: Partial<DashboardOverview['attention']>
  campaigns?: Partial<DashboardOverview['campaigns']>
}): DashboardOverview {
  return {
    attention: {
      waiting: 0,
      oldestWaitingSince: null,
      waitingOverTarget: 0,
      unassigned: 0,
      windowsClosing: 0,
      failed: 0,
      failedMessages: [],
      queue: [],
      ...patch.attention,
    },
    campaigns: {
      latestBroadcast: null,
      automationRuns: 0,
      automationFailed: 0,
      flowFailed: 0,
      topFailingFlow: null,
      templatesApproved: 0,
      templatesRejected: 0,
      ...patch.campaigns,
    },
  } as DashboardOverview
}

describe('buildAttentionItems', () => {
  it('is empty when nothing needs attention', () => {
    expect(buildAttentionItems(overview({}))).toEqual([])
  })

  it('orders worst first and keeps the first known failure reason', () => {
    const items = buildAttentionItems(
      overview({
        attention: {
          unassigned: 2,
          windowsClosing: 1,
          failed: 3,
          failedMessages: [
            { id: 'a', conversationId: 'c', contactName: null, contactPhone: null, preview: null, errorCode: null, errorTitle: null, at: '' },
            { id: 'b', conversationId: 'c', contactName: null, contactPhone: null, preview: null, errorCode: 131026, errorTitle: 'Message undeliverable', at: '' },
          ],
        },
        campaigns: { templatesRejected: 1, topFailingFlow: { id: 'f1', name: 'Welcome', failed: 4 } },
      }),
    )
    expect(items.map((i) => i.id)).toEqual(['failed', 'flow', 'closing', 'unassigned', 'templates'])
    expect(items[0]).toMatchObject({ reason: 'Message undeliverable' })
    expect(items[1]).toMatchObject({ href: '/flows/f1', name: 'Welcome' })
  })

  it('skips a failing flow with zero failures', () => {
    const items = buildAttentionItems(overview({ campaigns: { topFailingFlow: { id: 'f', name: 'x', failed: 0 } } }))
    expect(items).toEqual([])
  })
})

describe('percentChange', () => {
  it('returns null without a previous value', () => {
    expect(percentChange(5, 0)).toBeNull()
  })
  it('handles growth and drops', () => {
    expect(percentChange(15, 10)).toBe(50)
    expect(percentChange(5, 10)).toBe(-50)
  })
})
