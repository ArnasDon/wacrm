import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  preAcceptCall,
  acceptCall,
  rejectCall,
  terminateCall,
  getCallSettings,
  verifyOutboundPermission,
  connectOutboundCall,
  sendCallPermissionRequest,
  META_CALLS_API_VERSION,
} from './calls-api'

describe('calls-api', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('uses META_CALLS_API_VERSION v23.0', () => {
    expect(META_CALLS_API_VERSION).toBe('v23.0')
  })

  it('sends pre_accept request with SDP payload', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    })
    global.fetch = fetchMock

    const res = await preAcceptCall({
      phoneNumberId: '12345',
      accessToken: 'test_token',
      waCallId: 'call_999',
      userSdp: 'v=0...',
    })

    expect(res).toEqual({ success: true })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://graph.facebook.com/v23.0/12345/calls',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer test_token',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          call_id: 'call_999',
          action: 'pre_accept',
          session: { sdp_type: 'answer', sdp: 'v=0...' },
        }),
      })
    )
  })

  it('sends accept request with SDP payload', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    })
    global.fetch = fetchMock

    const res = await acceptCall({
      phoneNumberId: '12345',
      accessToken: 'test_token',
      waCallId: 'call_999',
      userSdp: 'v=0...',
    })

    expect(res).toEqual({ success: true })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://graph.facebook.com/v23.0/12345/calls',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          call_id: 'call_999',
          action: 'accept',
          session: { sdp_type: 'answer', sdp: 'v=0...' },
        }),
      })
    )
  })

  it('sends reject request', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    })
    global.fetch = fetchMock

    const res = await rejectCall({
      phoneNumberId: '12345',
      accessToken: 'test_token',
      waCallId: 'call_999',
    })

    expect(res).toEqual({ success: true })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://graph.facebook.com/v23.0/12345/calls',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          call_id: 'call_999',
          action: 'reject',
        }),
      })
    )
  })

  it('sends terminate request', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    })
    global.fetch = fetchMock

    const res = await terminateCall({
      phoneNumberId: '12345',
      accessToken: 'test_token',
      waCallId: 'call_999',
    })

    expect(res).toEqual({ success: true })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://graph.facebook.com/v23.0/12345/calls',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          call_id: 'call_999',
          action: 'terminate',
        }),
      })
    )
  })

  it('queries getCallSettings on the /settings edge and parses the calling block', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        calling: {
          status: 'ENABLED',
          call_icon_visibility: 'DEFAULT',
          callback_permission_status: 'DISABLED',
        },
      }),
    })
    global.fetch = fetchMock

    const res = await getCallSettings({
      phoneNumberId: '12345',
      accessToken: 'test_token',
    })

    expect(res).toEqual({
      status: 'ENABLED',
      callIconVisibility: 'DEFAULT',
      callbackPermissionStatus: 'DISABLED',
    })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://graph.facebook.com/v23.0/12345/settings',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer test_token',
        }),
      })
    )
  })

  it('passes NOT_SET through instead of flattening it to DISABLED', async () => {
    // Exactly what a real, never-configured number returned. NOT_SET is
    // not DISABLED: nobody turned Calling off, it was never set up. The
    // previous union omitted this value, so the runtime result escaped
    // its own declared type.
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        calling: {
          status: 'NOT_SET',
          call_icon_visibility: 'NOT_SET',
          callback_permission_status: 'NOT_SET',
        },
        storage_configuration: { status: 'DEFAULT' },
      }),
    })

    const res = await getCallSettings({ phoneNumberId: '12345', accessToken: 't' })

    expect(res).toEqual({
      status: 'NOT_SET',
      callIconVisibility: 'NOT_SET',
      callbackPermissionStatus: 'NOT_SET',
    })
  })

  it('reports NOT_SET when the calling block is absent entirely', async () => {
    // No `calling` key at all is the same situation as NOT_SET.
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })

    const res = await getCallSettings({ phoneNumberId: '12345', accessToken: 't' })

    expect(res).toEqual({
      status: 'NOT_SET',
      callIconVisibility: null,
      callbackPermissionStatus: null,
    })
  })

  it('throws error message from Meta error response when fetch fails', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: { message: 'Invalid call_id' } }),
    })
    global.fetch = fetchMock

    await expect(
      rejectCall({
        phoneNumberId: '12345',
        accessToken: 'test_token',
        waCallId: 'invalid_id',
      })
    ).rejects.toThrow('Invalid call_id')
  })

  describe('verifyOutboundPermission', () => {
    const start = { action_name: 'start_call', can_perform_action: true }
    const soon = Math.floor(Date.now() / 1000) + 3600
    const check = (body: object, options = {}) => {
      global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => body })
      return verifyOutboundPermission({ phoneNumberId: '1', accessToken: 't', recipient: '51900000001', explicitGrantRequired: false, ...options })
    }

    it('follows the permission Meta reports at the moment of dialling', async () => {
      expect(await check({ permission: { status: 'temporary', expiration_time: soon }, actions: [start] })).toBe(true)
      expect(await check({ permission: { status: 'permanent' }, actions: [start] })).toBe(true)
      expect(await check({ permission: { status: 'temporary', expiration_time: soon - 7200 }, actions: [start] })).toBe(false)
      expect(await check({ permission: { status: 'no_permission' }, actions: [start] })).toBe(false)
      expect(await check({ permission: { status: 'permanent' }, actions: [{ ...start, can_perform_action: false }] })).toBe(false)
      expect(await check({})).toBe(false)
    })

    it('does not read the default state of quality-based numbers as an authorization', async () => {
      const body = { permission: { status: 'permanent' }, actions: [start] }
      expect(await check(body, { explicitGrantRequired: true })).toBe(false)
      expect(await check(body, { explicitGrantRequired: true, explicitGrantRecorded: true })).toBe(true)
    })
  })

  it('addresses a customer who hides their number by their WhatsApp id', async () => {
    const line = { phoneNumberId: '1', accessToken: 't', recipient: 'PE.1349' }
    const answers = [
      { permission: { status: 'no_permission' }, actions: [] },
      { calls: [{ id: 'wacid.1' }] },
      { messages: [{ id: 'wamid.1' }] },
    ]
    const fetchMock = vi.fn(async (..._request: [string, RequestInit]) => ({ ok: true, json: async () => answers.shift() }))
    global.fetch = fetchMock as never

    await verifyOutboundPermission({ ...line, explicitGrantRequired: false })
    await connectOutboundCall({ ...line, sdp: 'v=0', sessionId: 's' })
    await sendCallPermissionRequest({ ...line, text: '¿Podemos llamarte?' })

    const [query, call, request] = fetchMock.mock.calls
    expect(new URL(query[0]).search).toBe('?recipient=PE.1349')
    for (const [, init] of [call, request]) {
      const body = JSON.parse(String(init.body))
      expect(body).toMatchObject({ recipient: 'PE.1349' })
      expect(body).not.toHaveProperty('to')
    }
  })
})
