import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeDb, has, writes, type RecordedQuery } from '@/lib/calls/test-db'

vi.mock('@/lib/auth/account', () => ({
  toErrorResponse: (error: { message: string; status?: number }) =>
    Response.json({ error: error.message }, { status: error.status ?? 500 }),
}))
vi.mock('@/lib/auth/permissions-server', () => ({ requirePermission: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: vi.fn() }))
vi.mock('@/lib/calls/transcription', () => ({ prepareCallTranscription: vi.fn() }))
vi.mock('@/lib/whatsapp/calls-api', () => ({
  preAcceptCall: vi.fn(), acceptCall: vi.fn(), rejectCall: vi.fn(), terminateCall: vi.fn(),
}))

import { requirePermission } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { prepareCallTranscription } from '@/lib/calls/transcription'
import { acceptCall, preAcceptCall, rejectCall, terminateCall } from '@/lib/whatsapp/calls-api'
import { POST as claim } from './[id]/claim/route'
import { POST as answer } from './[id]/answer/route'
import { POST as connected } from './[id]/connected/route'
import { POST as hangup } from './[id]/hangup/route'

const meta = { accountId: 'acc', phoneNumberId: 'line', waCallId: 'wacid' }
const CALL_ID = '11111111-1111-4111-8111-111111111111'
const row = { id: CALL_ID, phone_number_id: 'line', wa_call_id: 'wacid', answer_sdp: 'v=0 saved', contact_id: 'contact', transcription_skipped: false }

function setup(answerQuery: (query: RecordedQuery) => unknown = () => row) {
  const db = fakeDb(answerQuery)
  vi.mocked(supabaseAdmin).mockReturnValue(db.client)
  return db
}
const run = (route: typeof answer, body?: object) => route(
  new Request('http://localhost/', { method: 'POST', body: body && JSON.stringify(body) }),
  { params: Promise.resolve({ id: CALL_ID }) },
)

describe('call control routes', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(requirePermission).mockResolvedValue({ userId: 'me', accountId: 'acc' } as never)
    vi.mocked(rejectCall).mockResolvedValue({ success: true })
    vi.mocked(terminateCall).mockResolvedValue({ success: true })
  })

  it('refuses every action without calls.control, before touching Meta or the database', async () => {
    vi.mocked(requirePermission).mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }))
    for (const route of [claim, answer, connected, hangup]) expect((await run(route, { userSdp: 'v=0' })).status).toBe(403)
    expect(requirePermission).toHaveBeenCalledWith('calls.control')
    expect(supabaseAdmin).not.toHaveBeenCalled()
  })

  it('reserves a ringing call addressed to this agent, for one person only', async () => {
    let db = setup()
    expect((await run(claim, { skipTranscription: true })).status).toBe(200)
    const [write] = writes(db.queries, 'call_sessions')
    expect(write.calls[0]).toEqual(['update', expect.objectContaining({ answered_by: 'me', status: 'claimed', transcription_skipped: true })])
    expect(has(write, 'eq', 'account_id', 'acc')).toBe(true)
    expect(has(write, 'eq', 'status', 'ringing')).toBe(true)
    expect(has(write, 'is', 'answered_by', null)).toBe(true)
    expect(has(write, 'contains', 'ring_user_ids', ['me'])).toBe(true)
    db = setup(() => null)
    expect((await run(claim)).status).toBe(409)
  })

  it('pre-accepts only the call this agent has reserved', async () => {
    const db = setup()
    expect((await run(answer, { userSdp: 'v=0 mine' })).status).toBe(200)
    const [write] = writes(db.queries, 'call_sessions')
    expect(has(write, 'eq', 'answered_by', 'me')).toBe(true)
    expect(has(write, 'eq', 'status', 'claimed')).toBe(true)
    expect(has(write, 'is', 'answer_sdp', null)).toBe(true)
    expect(preAcceptCall).toHaveBeenCalledWith({ ...meta, userSdp: 'v=0 mine' })
    setup(() => null)
    vi.mocked(preAcceptCall).mockClear()
    expect((await run(answer, { userSdp: 'v=0' })).status).toBe(409)
    expect(preAcceptCall).not.toHaveBeenCalled()
  })

  it('rejects a malformed answer and reports a refusal from Meta', async () => {
    setup()
    expect((await run(answer, { userSdp: 'nope' })).status).toBe(400)
    vi.mocked(preAcceptCall).mockRejectedValue(new Error('meta'))
    const db = setup()
    expect((await run(answer, { userSdp: 'v=0' })).status).toBe(502)
    expect(writes(db.queries, 'call_sessions')[1].calls[0]).toEqual(['update', { status: 'failed', end_reason: 'pre_accept_failed' }])
    expect(rejectCall).toHaveBeenCalledWith(meta)
  })

  it('accepts with the same SDP, adds transcription only when authorized, and records the connection', async () => {
    const transcription = { status: 'ENABLED', purpose: 'Calidad', announcement_language: 'es' } as const
    vi.mocked(prepareCallTranscription).mockResolvedValue(transcription)
    const db = setup()
    expect((await run(connected)).status).toBe(200)
    expect(prepareCallTranscription).toHaveBeenCalledWith('acc', CALL_ID, 'contact', false)
    expect(acceptCall).toHaveBeenCalledWith({ ...meta, userSdp: 'v=0 saved', transcription })
    expect(writes(db.queries, 'call_sessions').at(-1)!.calls[0]).toEqual(['update', { status: 'connected', connected_at: expect.any(String) }])
  })

  it('still connects the call when there is no consent', async () => {
    setup()
    expect((await run(connected)).status).toBe(200)
    expect(acceptCall).toHaveBeenCalledWith({ ...meta, userSdp: 'v=0 saved', transcription: undefined })
  })

  it('rejects a ringing call and terminates an active one', async () => {
    let db = setup()
    expect((await run(hangup, { action: 'reject' })).status).toBe(200)
    expect(rejectCall).toHaveBeenCalledWith(meta)
    expect(has(writes(db.queries, 'call_sessions')[0], 'contains', 'ring_user_ids', ['me'])).toBe(true)
    db = setup()
    expect((await run(hangup)).status).toBe(200)
    expect(terminateCall).toHaveBeenCalledWith(meta)
    expect(has(writes(db.queries, 'call_sessions')[0], 'eq', 'answered_by', 'me')).toBe(true)
  })

  it('cancels an outbound call that has no Meta identifier yet', async () => {
    setup(() => ({ ...row, wa_call_id: 'pending:call' }))
    expect((await run(hangup)).status).toBe(200)
    expect(terminateCall).not.toHaveBeenCalled()
  })

  it('lets the agent try again when Meta could not end the call', async () => {
    vi.mocked(terminateCall).mockRejectedValue(new Error('meta'))
    const db = setup()
    expect((await run(hangup)).status).toBe(502)
    expect(writes(db.queries, 'call_sessions')[1].calls[0]).toEqual(['update', { hangup_started_at: null, end_reason: null }])
  })
})
