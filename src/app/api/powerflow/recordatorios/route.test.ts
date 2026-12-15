import { afterEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ procesar: vi.fn() }))
vi.mock('@/lib/automations/admin-client', () => ({ supabaseAdmin: () => ({}) }))
vi.mock('@/lib/automations/meta-send', () => ({ engineSendTemplate: vi.fn() }))
vi.mock('@/lib/flows/meta-send', () => ({ engineSendInteractiveButtons: vi.fn() }))
vi.mock('@/lib/powerflow/recordatorios', () => ({ procesarRecordatorios: h.procesar }))

import { GET } from './route'

const req = (secret?: string) =>
  new Request('https://x/api/powerflow/recordatorios', {
    headers: secret ? { 'x-cron-secret': secret } : {},
  })

afterEach(() => {
  delete process.env.PF_CRON_SECRET
  delete process.env.AUTOMATION_CRON_SECRET
  h.procesar.mockReset()
})

describe('GET /api/powerflow/recordatorios', () => {
  it('503 sin secreto configurado', async () => {
    expect((await GET(req('x'))).status).toBe(503)
  })

  it('401 con secreto equivocado o sin encabezado', async () => {
    process.env.PF_CRON_SECRET = 'abc123'
    expect((await GET(req('nope'))).status).toBe(401)
    expect((await GET(req())).status).toBe(401)
    expect(h.procesar).not.toHaveBeenCalled()
  })

  it('acepta PF_CRON_SECRET o AUTOMATION_CRON_SECRET', async () => {
    process.env.PF_CRON_SECRET = 'abc123'
    process.env.AUTOMATION_CRON_SECRET = 'otro456'
    h.procesar.mockResolvedValue({ revisadas: 1, enviadas: 1, omitidas: [] })
    expect((await GET(req('abc123'))).status).toBe(200)
    expect((await GET(req('otro456'))).status).toBe(200)
    expect(h.procesar).toHaveBeenCalledTimes(2)
  })

  it('500 si el proceso falla', async () => {
    process.env.PF_CRON_SECRET = 'abc123'
    h.procesar.mockRejectedValue(new Error('boom'))
    expect((await GET(req('abc123'))).status).toBe(500)
  })
})
