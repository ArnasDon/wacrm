import crypto from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
type Filter = (row: Row) => boolean

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  afterCallbacks: [] as (() => Promise<void> | void)[],
}))

function readColumn(row: Row, column: string): unknown {
  return column
    .split('.')
    .reduce<unknown>((value, key) => (value as Row | undefined)?.[key], row)
}

function makeQuery(table: string) {
  const rows = (h.tables[table] ??= [])
  const filters: Filter[] = []
  let patch: Row | null = null

  const addFilter = (column: string, filter: Filter) => {
    if (patch && column.includes('.')) {
      throw new Error(`PostgREST does not scope an UPDATE by ${column}`)
    }
    filters.push(filter)
    return query
  }

  const query = {
    select: () => query,
    update: (next: Row) => {
      patch = next
      return query
    },
    insert: (row: Row) => {
      rows.push(row)
      return Promise.resolve({ error: null })
    },
    eq: (column: string, value: unknown) =>
      addFilter(column, (row) => readColumn(row, column) === value),
    is: (column: string, value: unknown) =>
      addFilter(column, (row) => (readColumn(row, column) ?? null) === value),
    in: (column: string, values: unknown[]) =>
      addFilter(column, (row) => values.includes(readColumn(row, column))),
    then: (resolve: (result: { data: Row[]; error: null }) => unknown) => {
      const matched = rows.filter((row) => filters.every((f) => f(row)))
      if (patch) for (const row of matched) Object.assign(row, patch)
      return Promise.resolve(resolve({ data: matched, error: null }))
    },
  }
  return query
}

vi.mock('next/server', () => ({
  after: (cb: () => Promise<void> | void) => {
    h.afterCallbacks.push(cb)
  },
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, ...init }),
  },
}))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: makeQuery }),
}))
vi.mock('@/lib/automations/engine', () => ({
  runAutomationsForTrigger: vi.fn(),
  resumeAwaitingReply: vi.fn(),
}))
vi.mock('@/lib/flows/engine', () => ({ dispatchInboundToFlows: vi.fn() }))
vi.mock('@/lib/ai/auto-reply', () => ({ dispatchInboundToAiReply: vi.fn() }))
vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: vi.fn() }))
vi.mock('@/lib/whatsapp/message-status-sync', () => ({
  applyMessageStatus: vi.fn(async () => []),
}))

import { encrypt } from '@/lib/whatsapp/encryption'
import { forgetRejectedAppSecrets } from '@/lib/whatsapp/app-binding'
import { POST } from './route'

const FIRST_APP_SECRET = 'first-app-secret'
const SECOND_APP_SECRET = 'second-app-secret'

const APP_BY_TOKEN: Record<string, { id: string; secret: string }> = {
  'first-token': { id: '1001', secret: FIRST_APP_SECRET },
  'second-token': { id: '1002', secret: SECOND_APP_SECRET },
}

function metaResponse(status: number, body: Row) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }))
}

const invalidToken = () =>
  metaResponse(401, { error: { code: 190, message: 'Invalid OAuth access token signature.' } })

function meta(url: string, init: { headers: { Authorization: string } }) {
  const { pathname, searchParams } = new URL(url)
  const caller = init.headers.Authorization.replace('Bearer ', '')
  if (pathname.endsWith('/app')) {
    const app = APP_BY_TOKEN[caller]
    return app ? metaResponse(200, { id: app.id }) : invalidToken()
  }
  const callingApp = Object.values(APP_BY_TOKEN).find((app) => `${app.id}|${app.secret}` === caller)
  if (!callingApp) return invalidToken()
  const inspected = APP_BY_TOKEN[searchParams.get('input_token') ?? '']
  return metaResponse(200, { data: { app_id: inspected?.id, is_valid: true } })
}

const metaWithUnexpectedAnswer = () => metaResponse(200, { id: '1001', data: { app_id: '9999' } })
const metaUnavailable = () => metaResponse(503, {})

const fetchMock = vi.fn()

function messageEntry(wabaId: string, phoneNumberId: string): Row {
  return {
    id: wabaId,
    changes: [
      {
        field: 'messages',
        value: {
          metadata: { phone_number_id: phoneNumberId },
          contacts: [{ wa_id: '15551230000', profile: { name: 'Ada' } }],
          messages: [{ id: 'wamid.in', from: '15551230000', timestamp: '1700000100', type: 'text' }],
        },
      },
    ],
  }
}

async function deliver(secret: string, entry: Row) {
  const body = JSON.stringify({ entry: [entry] })
  const signature = crypto.createHmac('sha256', secret).update(body).digest('hex')
  const response = await POST(
    new Request('http://localhost/api/whatsapp/webhook', {
      method: 'POST',
      headers: { 'x-hub-signature-256': `sha256=${signature}` },
      body,
    }),
  )
  for (const cb of h.afterCallbacks.splice(0)) await cb()
  return response
}

function statusEntry(wabaId: string, phoneNumberId: string, wamid: string): Row {
  return {
    id: wabaId,
    changes: [
      {
        field: 'messages',
        value: {
          metadata: { phone_number_id: phoneNumberId },
          statuses: [
            {
              id: wamid,
              status: 'failed',
              timestamp: '1700000100',
              recipient_id: '15551230000',
            },
          ],
        },
      },
    ],
  }
}

function templateEntry(wabaId: string, field: string, value: Row): Row {
  return { id: wabaId, changes: [{ field, value }] }
}

const config = (accountId: string) =>
  h.tables.whatsapp_config.find((r) => r.account_id === accountId)
const recipient = (id: string) => h.tables.broadcast_recipients.find((r) => r.id === id)
const template = (id: string) => h.tables.message_templates.find((r) => r.id === id)

describe('webhook deliveries from several Meta apps stay inside their own account', () => {
  beforeEach(() => {
    vi.stubEnv('META_APP_SECRET', `${FIRST_APP_SECRET},${SECOND_APP_SECRET}`)
    for (const level of ['error', 'warn', 'info'] as const) {
      vi.spyOn(console, level).mockImplementation(() => {})
    }
    h.afterCallbacks.length = 0
    forgetRejectedAppSecrets()
    fetchMock.mockReset().mockImplementation(meta)
    vi.stubGlobal('fetch', fetchMock)
    h.tables = {
      whatsapp_config: [
        {
          id: 'cfg-1',
          account_id: 'acc-1',
          user_id: 'admin-1',
          phone_number_id: 'pn-1',
          waba_id: 'waba-1',
          access_token: encrypt('first-token'),
          registered_at: null,
        },
        {
          id: 'cfg-2',
          account_id: 'acc-2',
          user_id: 'admin-2',
          phone_number_id: 'pn-2',
          waba_id: 'waba-2',
          access_token: encrypt('second-token'),
          registered_at: null,
        },
      ],
      broadcast_recipients: [
        {
          id: 'recipient-1',
          status: 'sent',
          whatsapp_message_id: 'wamid.first',
          broadcasts: { account_id: 'acc-1' },
        },
        {
          id: 'recipient-2',
          status: 'sent',
          whatsapp_message_id: 'wamid.second',
          broadcasts: { account_id: 'acc-2' },
        },
      ],
      message_templates: [
        {
          id: 'template-1',
          account_id: 'acc-1',
          meta_template_id: '111',
          status: 'APPROVED',
          quality_score: 'GREEN',
        },
        {
          id: 'template-2',
          account_id: 'acc-2',
          meta_template_id: '222',
          status: 'APPROVED',
          quality_score: 'GREEN',
        },
      ],
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('updates the broadcast recipient of the account that owns the number', async () => {
    await deliver(SECOND_APP_SECRET, statusEntry('waba-2', 'pn-2', 'wamid.second'))
    expect(recipient('recipient-2')?.status).toBe('failed')
  })

  it("leaves another account's broadcast recipient alone", async () => {
    await deliver(SECOND_APP_SECRET, statusEntry('waba-2', 'pn-2', 'wamid.first'))
    expect(recipient('recipient-1')?.status).toBe('sent')
  })

  it('leaves every broadcast recipient alone when the number belongs to no account', async () => {
    await deliver(SECOND_APP_SECRET, statusEntry('waba-2', 'pn-unknown', 'wamid.first'))
    expect(recipient('recipient-1')?.status).toBe('sent')
  })

  it('updates the template of the account that owns the WABA', async () => {
    await deliver(
      SECOND_APP_SECRET,
      templateEntry('waba-2', 'message_template_status_update', {
        event: 'DISABLED',
        message_template_id: '222',
      }),
    )
    expect(template('template-2')?.status).toBe('DISABLED')
  })

  it("leaves another account's template status alone", async () => {
    await deliver(
      SECOND_APP_SECRET,
      templateEntry('waba-2', 'message_template_status_update', {
        event: 'DISABLED',
        message_template_id: '111',
      }),
    )
    expect(template('template-1')?.status).toBe('APPROVED')
  })

  it("leaves another account's template quality alone", async () => {
    await deliver(
      SECOND_APP_SECRET,
      templateEntry('waba-2', 'message_template_quality_update', {
        message_template_id: '111',
        new_quality_score: 'RED',
      }),
    )
    expect(template('template-1')?.quality_score).toBe('GREEN')
  })

  it('leaves every template alone when the WABA belongs to no account', async () => {
    await deliver(
      SECOND_APP_SECRET,
      templateEntry('waba-unknown', 'message_template_status_update', {
        event: 'DISABLED',
        message_template_id: '111',
      }),
    )
    expect(template('template-1')?.status).toBe('APPROVED')
  })

  it('accepts an inbound message signed by the app behind the account token', async () => {
    await deliver(FIRST_APP_SECRET, messageEntry('waba-1', 'pn-1'))
    expect(config('acc-1')?.registered_at).not.toBeNull()
  })

  it("refuses an inbound message that names another app's number", async () => {
    await deliver(SECOND_APP_SECRET, messageEntry('waba-1', 'pn-1'))
    expect(config('acc-1')?.registered_at).toBeNull()
  })

  it("refuses a status that names another app's number", async () => {
    await deliver(SECOND_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'))
    expect(recipient('recipient-1')?.status).toBe('sent')
  })

  it("refuses a template event that names another app's WABA", async () => {
    await deliver(
      SECOND_APP_SECRET,
      templateEntry('waba-1', 'message_template_status_update', {
        event: 'DISABLED',
        message_template_id: '111',
      }),
    )
    expect(template('template-1')?.status).toBe('APPROVED')
  })

  it('keeps refusing a foreign app after the account has been bound', async () => {
    await deliver(FIRST_APP_SECRET, messageEntry('waba-1', 'pn-1'))
    await deliver(SECOND_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'))
    expect(recipient('recipient-1')?.status).toBe('sent')
  })

  it('refuses when Meta reports that the token belongs to some other app', async () => {
    fetchMock.mockImplementation(metaWithUnexpectedAnswer)
    await deliver(SECOND_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'))
    expect(recipient('recipient-1')?.status).toBe('sent')
  })

  it('refuses while Meta is unreachable and recovers on the next delivery', async () => {
    fetchMock.mockImplementation(metaUnavailable)
    await deliver(FIRST_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'))
    expect(recipient('recipient-1')?.status).toBe('sent')

    fetchMock.mockImplementation(meta)
    await deliver(FIRST_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'))
    expect(recipient('recipient-1')?.status).toBe('failed')
  })

  it('asks Meta once, then remembers the app behind the account', async () => {
    await deliver(FIRST_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'))
    const callsForFirstDelivery = fetchMock.mock.calls.length
    await deliver(FIRST_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'))
    expect(callsForFirstDelivery).toBeGreaterThan(0)
    expect(fetchMock).toHaveBeenCalledTimes(callsForFirstDelivery)
  })

  it('checks again once the account saves a different access token', async () => {
    await deliver(FIRST_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.unknown'))
    Object.assign(config('acc-1')!, { access_token: encrypt('second-token') })
    await deliver(FIRST_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'))
    expect(recipient('recipient-1')?.status).toBe('sent')
  })

  it('never asks Meta on a deployment with a single app', async () => {
    vi.stubEnv('META_APP_SECRET', `${FIRST_APP_SECRET},${FIRST_APP_SECRET}`)
    await deliver(FIRST_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'))
    expect(recipient('recipient-1')?.status).toBe('failed')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not ask Meta again for an app it already refused', async () => {
    await deliver(SECOND_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'))
    const callsForFirstDelivery = fetchMock.mock.calls.length
    expect(callsForFirstDelivery).toBeGreaterThan(0)
    await deliver(SECOND_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'))
    expect(fetchMock).toHaveBeenCalledTimes(callsForFirstDelivery)
  })
})
