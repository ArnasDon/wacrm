import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeDb, has, type RecordedQuery } from './test-db'

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: vi.fn() }))
vi.mock('@/lib/push/deliver', () => ({ sendAccountPush: vi.fn() }))
vi.mock('@/lib/ai/auto-reply', () => ({ dispatchInboundToAiReply: vi.fn() }))
vi.mock('./transcription', () => ({ processCallTranscripts: vi.fn() }))

import { supabaseAdmin } from '@/lib/supabase/admin'
import { sendAccountPush } from '@/lib/push/deliver'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { drainCallJobs, followUpMissedCall, scheduleEscalation } from './jobs'

beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('alerts the rest of the team when the priority window ends, retrying once if the clock was early', async () => {
  const answers = [null, ['a2']]
  const db = fakeDb(undefined, () => answers.shift())
  vi.mocked(supabaseAdmin).mockReturnValue(db.client)
  scheduleEscalation('acc', 'call', 15_000)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(db.rpc).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(250)
  expect(sendAccountPush).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(db.rpc).toHaveBeenCalledTimes(2)
  expect(sendAccountPush).toHaveBeenCalledExactlyOnceWith({ accountId: 'acc', userIds: ['a2'], kind: 'call', callId: 'call' })
})

function missed(overrides: Record<string, unknown> = {}) {
  const tables: Record<string, unknown> = {
    contact_tasks: { id: 'task', conversation_id: 'conv', contact_id: 'contact' },
    call_sessions: { wa_call_id: 'wacid', phone_number_id: 'line', created_at: '2026-12-16T12:00:00Z' },
    whatsapp_config: { user_id: 'owner' },
    call_workspace_settings: { distribution_enabled: true },
    ...overrides,
  }
  const db = fakeDb((query: RecordedQuery) => tables[query.table])
  vi.mocked(supabaseAdmin).mockReturnValue(db.client)
  return db
}

it('continues on WhatsApp once per missed call', async () => {
  const db = missed()
  await followUpMissedCall('acc', 'call')
  expect(dispatchInboundToAiReply).toHaveBeenCalledWith(expect.objectContaining({
    accountId: 'acc', conversationId: 'conv', source: { kind: 'missed_call', id: 'wacid', activityAt: '2026-12-16T12:00:00Z' },
  }))
  const claim = db.queries.find((query) => query.table === 'call_sessions')!
  expect(has(claim, 'is', 'followup_started_at', null)).toBe(true)
  expect(has(claim, 'eq', 'outcome', 'missed')).toBe(true)
})

it.each([
  ['another worker already took it', { call_sessions: null }],
  ['the feature was switched off', { call_workspace_settings: { distribution_enabled: false } }],
  ['the company has no callback task', { contact_tasks: null }],
])('sends nothing when %s', async (_name, overrides) => {
  missed(overrides)
  await followUpMissedCall('acc', 'call')
  expect(dispatchInboundToAiReply).not.toHaveBeenCalled()
})

it('closes an answered call whose end never arrived, with the time it was really alive', async () => {
  const lost = { id: 'call', account_id: 'acc', phone_number_id: 'line', wa_call_id: 'wacid', conversation_id: 'conv', contact_id: 'contact',
    direction: 'USER_INITIATED', connected_at: '2026-12-16T12:00:00Z', last_seen_at: '2026-12-16T12:02:05Z', created_at: '2026-12-16T11:59:50Z', ended_at: null }
  const db = fakeDb((query: RecordedQuery) => query.calls.some(([method, column]) => method === 'or' && String(column).includes('last_seen_at')) ? [lost] : [])
  vi.mocked(supabaseAdmin).mockReturnValue(db.client)
  await drainCallJobs()
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('finish_whatsapp_call', expect.objectContaining({
    p_account: 'acc', p_call: 'wacid', p_duration: 125, p_at: '2026-12-16T12:02:05Z', p_signal: 'lost',
  }))
})
