import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  listWabaPhoneNumbers: vi.fn(),
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: mocks.requireRole,
  toErrorResponse: () => Response.json({ error: 'Forbidden' }, { status: 403 }),
}))
vi.mock('@/lib/whatsapp/meta-api', () => ({ listWabaPhoneNumbers: mocks.listWabaPhoneNumbers }))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function lookup(body: unknown) {
  return POST(new Request('http://localhost/api/whatsapp/config/phone-numbers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }))
}

beforeEach(() => {
  vi.resetAllMocks()
  __resetRateLimitForTests()
  mocks.requireRole.mockResolvedValue({ userId: 'admin-1' })
})

describe('phone number lookup', () => {
  it('requires an admin before contacting Meta', async () => {
    mocks.requireRole.mockRejectedValue(new Error('Forbidden'))
    expect((await lookup({ waba_id: '123', access_token: 'token' })).status).toBe(403)
    expect(mocks.listWabaPhoneNumbers).not.toHaveBeenCalled()
  })

  it.each([{}, { waba_id: '+123', access_token: 'token' }, { waba_id: '123' }])(
    'rejects incomplete credentials', async (body) => {
      expect((await lookup(body)).status).toBe(400)
      expect(mocks.listWabaPhoneNumbers).not.toHaveBeenCalled()
    },
  )

  it('returns numbers for the requested account without returning the token', async () => {
    const numbers = [{ id: '456', display_phone_number: '+254 123' }]
    mocks.listWabaPhoneNumbers.mockResolvedValue(numbers)
    const response = await lookup({ waba_id: '123', access_token: ' token ' })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ numbers })
    expect(mocks.listWabaPhoneNumbers).toHaveBeenCalledWith({ wabaId: '123', accessToken: 'token' })
  })

  it('reports Meta lookup failures without saving anything', async () => {
    mocks.listWabaPhoneNumbers.mockRejectedValue(new Error('Meta unavailable'))
    const response = await lookup({ waba_id: '123', access_token: 'token' })
    expect(response.status).toBe(502)
    expect((await response.json()).meta.step).toBe('waba_phone_numbers')
  })
})
