import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeDb, has, writes, type RecordedQuery } from '@/lib/calls/test-db'

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: vi.fn() }))
vi.mock('@/lib/whatsapp/resolve-conversation', () => ({ resolveConversationByPhone: vi.fn() }))
vi.mock('@/lib/push/deliver', () => ({ sendAccountPush: vi.fn() }))
vi.mock('@/lib/calls/jobs', () => ({ followUpMissedCall: vi.fn(), scheduleEscalation: vi.fn() }))
vi.mock('@/lib/calls/transcription', () => ({ queueCallTranscript: vi.fn() }))
vi.mock('@/lib/whatsapp/calls-api', () => ({ terminateCall: vi.fn() }))

import { supabaseAdmin } from '@/lib/supabase/admin'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendAccountPush } from '@/lib/push/deliver'
import { followUpMissedCall, scheduleEscalation } from '@/lib/calls/jobs'
import { queueCallTranscript } from '@/lib/calls/transcription'
import { terminateCall } from '@/lib/whatsapp/calls-api'
import { handleCallsWebhookChange, isCallsWebhookField, type WhatsAppCall, type WhatsAppCallStatus } from './call-webhook'

const OUTGOING = '7c9e6679-7425-40de-944b-e07fc1f90ae7'
const now = () => String(Math.floor(Date.now() / 1000))

function setup(options: {
  settings?: object | null
  assigned?: string | null
  available?: string[]
  session?: object | null
  finished?: string | null
} = {}) {
  const db = fakeDb((query: RecordedQuery) => {
    if (query.table === 'conversations') return { assigned_agent_id: options.assigned ?? null }
    if (query.table === 'call_workspace_settings') return options.settings ?? null
    if (query.table === 'profiles') return [{ user_id: 'online', account_role: 'agent' }, { user_id: 'offline', account_role: 'agent' }, { user_id: 'viewer', account_role: 'viewer' }]
    if (query.table === 'member_presence') return ['online', 'viewer'].map((user_id) => ({ user_id, status: 'online', last_seen_at: new Date().toISOString() }))
    if (query.table === 'call_sessions') {
      return query.calls.some(([method]) => method === 'upsert') ? { id: 'session-1' } : options.session ?? null
    }
    return null
  }, (name) => {
    if (name === 'call_available_agents') return options.available ?? []
    if (name === 'finish_whatsapp_call') return options.finished ?? null
    return true
  })
  vi.mocked(supabaseAdmin).mockReturnValue(db.client)
  vi.mocked(resolveConversationByPhone).mockResolvedValue({ conversationId: 'conv', contactId: 'contact', contactCreated: false })
  return db
}

const deliver = (calls: WhatsAppCall[], statuses?: WhatsAppCallStatus[]) => handleCallsWebhookChange('acc', {
  field: 'calls',
  value: { messaging_product: 'whatsapp', metadata: { phone_number_id: 'line' }, calls, statuses },
})
const offer = (): WhatsAppCall => ({
  id: 'wacid.1', from: '51900000001', event: 'connect', timestamp: now(), direction: 'USER_INITIATED',
  session: { sdp_type: 'offer', sdp: 'v=0\r\noffer' },
})
const upserted = (db: ReturnType<typeof setup>) =>
  writes(db.queries, 'call_sessions')[0]?.calls.find(([method]) => method === 'upsert')?.[1] as Record<string, unknown> | undefined

describe('calls webhook', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('only claims the calls field', () => {
    expect(isCallsWebhookField('calls')).toBe(true)
    expect(isCallsWebhookField('messages')).toBe(false)
  })

  it('rings the operators present in the inbox while distribution is off', async () => {
    const db = setup()
    await deliver([offer()])
    expect(upserted(db)).toMatchObject({
      account_id: 'acc', phone_number_id: 'line', wa_call_id: 'wacid.1', offer_sdp: 'v=0\r\noffer',
      ring_user_ids: ['online'], priority_until: null,
    })
    expect(sendAccountPush).not.toHaveBeenCalled()
    expect(scheduleEscalation).not.toHaveBeenCalled()
  })

  it('knows who calls without showing their number', async () => {
    const hidden = { ...offer(), from: undefined, from_user_id: 'PE.1349' }
    const call = (contacts: Array<{ profile?: { name?: string }; wa_id?: string; user_id?: string }>) =>
      handleCallsWebhookChange('acc', {
        field: 'calls',
        value: { messaging_product: 'whatsapp', metadata: { phone_number_id: 'line' }, calls: [hidden], contacts },
      })
    const db = setup()
    await call([{ profile: { name: 'Rosa' }, user_id: 'PE.1349' }])
    expect(resolveConversationByPhone).toHaveBeenLastCalledWith(expect.anything(), 'acc', 'PE.1349', 'Rosa')
    expect(upserted(db)).toMatchObject({ contact_id: 'contact', ring_user_ids: ['online'] })

    // Someone else's entry lends neither its number nor its name.
    setup()
    await call([{ profile: { name: 'Bruno' }, wa_id: '51900000002' }])
    expect(resolveConversationByPhone).toHaveBeenLastCalledWith(expect.anything(), 'acc', 'PE.1349', undefined)
  })

  it('gives the assigned agent the priority window, then schedules the team', async () => {
    const db = setup({ settings: { distribution_enabled: true, priority_seconds: 15 }, assigned: 'a1', available: ['a1', 'a2'] })
    await deliver([offer()])
    expect(upserted(db)).toMatchObject({ ring_user_ids: ['a1'], assigned_at_ring: 'a1', priority_until: expect.any(String) })
    expect(scheduleEscalation).toHaveBeenCalledWith('acc', 'session-1', 15_000)
    expect(sendAccountPush).toHaveBeenCalledWith({ accountId: 'acc', userIds: ['a1'], kind: 'call', callId: 'session-1' })
  })

  it.each([[null, 'nobody is assigned'], ['away', 'the assigned agent is away']])('rings the team at once when assigned is %s', async (assigned, _reason) => {
    const db = setup({ settings: { distribution_enabled: true, priority_seconds: 15 }, assigned, available: ['a1', 'a2'] })
    await deliver([offer()])
    expect(upserted(db)).toMatchObject({ ring_user_ids: ['a1', 'a2'], priority_until: null })
    expect(scheduleEscalation).not.toHaveBeenCalled()
  })

  it('ignores an offer that is stale, malformed or already known', async () => {
    for (const bad of [{ timestamp: '1700000000' }, { session: { sdp: 'nope' } }]) {
      const db = setup()
      await deliver([{ ...offer(), ...bad }])
      expect(writes(db.queries, 'call_sessions')).toHaveLength(0)
    }
    const db = setup({ session: { id: 's', outcome: null, direction: 'USER_INITIATED' } })
    await deliver([offer()])
    expect(writes(db.queries, 'call_sessions')).toHaveLength(0)
  })

  it('passes the end of a call to the database once and follows up only if it was recorded', async () => {
    const terminate: WhatsAppCall = { id: 'wacid.1', from: '51900000001', event: 'terminate', status: 'COMPLETED', timestamp: now() }
    const db = setup({ finished: 'session-1' })
    await deliver([terminate])
    expect(db.rpc).toHaveBeenCalledWith('finish_whatsapp_call', expect.objectContaining({
      p_account: 'acc', p_line: 'line', p_call: 'wacid.1', p_duration: 0, p_signal: 'completed', p_direction: 'USER_INITIATED',
    }))
    expect(followUpMissedCall).toHaveBeenCalledWith('acc', 'session-1')

    vi.mocked(followUpMissedCall).mockClear()
    setup({ finished: null })
    await deliver([terminate])
    expect(followUpMissedCall).not.toHaveBeenCalled()
  })

  it('marks an outbound call as answered only when the customer picks up', async () => {
    const db = setup()
    await deliver([], [
      { id: 'wacid.2', status: 'RINGING', type: 'call', timestamp: now() },
      { id: 'wacid.2', status: 'ACCEPTED', type: 'call', timestamp: now(), biz_opaque_callback_data: OUTGOING },
    ])
    const [update, ...rest] = writes(db.queries, 'call_sessions')
    expect(rest).toHaveLength(0)
    expect(update.calls[0]).toEqual(['update', expect.objectContaining({ status: 'connected', connected_at: expect.any(String) })])
    for (const filter of [['account_id', 'acc'], ['phone_number_id', 'line'], ['direction', 'BUSINESS_INITIATED'], ['status', 'claimed']]) {
      expect(has(update, 'eq', ...filter)).toBe(true)
    }
    expect(has(update, 'in', 'wa_call_id', ['wacid.2', `pending:${OUTGOING}`])).toBe(true)
  })

  it('ends an outbound call that the agent had already cancelled', async () => {
    setup({ session: { id: OUTGOING, outcome: null, direction: 'BUSINESS_INITIATED', wa_call_id: `pending:${OUTGOING}`, status: 'ended' } })
    await deliver([{ ...offer(), id: 'wacid.2', direction: 'BUSINESS_INITIATED', biz_opaque_callback_data: OUTGOING, session: { sdp_type: 'answer', sdp: 'v=0' } }])
    expect(terminateCall).toHaveBeenCalledWith({ accountId: 'acc', phoneNumberId: 'line', waCallId: 'wacid.2' })
  })

  it('queues a transcript without creating a customer message', async () => {
    const db = setup()
    const document = { id: '1', sha256: 'x', mime_type: 'application/json' }
    await deliver([{ id: 'wacid.1', event: 'call_transcription_available', call_transcript: { document } }])
    expect(queueCallTranscript).toHaveBeenCalledWith('acc', 'line', 'wacid.1', document)
    expect(db.queries).toHaveLength(0)
  })

  it('keeps processing the batch when one event fails', async () => {
    const db = setup({ finished: null })
    vi.mocked(queueCallTranscript).mockRejectedValueOnce(new Error('down'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await deliver([{ id: 'x', event: 'call_transcription_available' }, offer()])
    expect(upserted(db)).toBeDefined()
    expect(log).toHaveBeenCalledOnce()
    log.mockRestore()
  })
})
