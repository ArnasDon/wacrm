import crypto from 'node:crypto'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { encrypt } from '@/lib/whatsapp/encryption'

const configsByPhone = new Map<string, { account_id: string; app_secret: string | null }>()

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return {
    ...actual,
    after: vi.fn(),
  }
})

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table !== 'whatsapp_config') {
        throw new Error(`Unexpected table: ${table}`)
      }
      return {
        select: () => ({
          in: async (_col: string, values: string[]) => {
            const data = values
              .map((v) => configsByPhone.get(v))
              .filter((v): v is { account_id: string; app_secret: string | null } => Boolean(v))
            return { data, error: null }
          },
        }),
      }
    },
  }),
}))

function sign(rawBody: string, secret: string): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex')
}

function makePayload(phoneNumberId: string) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-1',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { phone_number_id: phoneNumberId },
              messages: [],
            },
          },
        ],
      },
    ],
  })
}

describe('POST /api/whatsapp/webhook per-account X-Hub-Signature-256', () => {
  let POST: typeof import('./route').POST

  beforeAll(async () => {
    ;({ POST } = await import('./route'))
  }, 30_000)

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key'
    delete process.env.META_APP_SECRET
    configsByPhone.clear()
    configsByPhone.set('phone-a', {
      account_id: 'acct-a',
      app_secret: encrypt('secret-a'),
    })
    configsByPhone.set('phone-b', {
      account_id: 'acct-b',
      app_secret: encrypt('secret-b'),
    })
  })

  it('passes for two accounts with different encrypted app secrets', async () => {
    const bodyA = makePayload('phone-a')
    const resA = await POST(
      new Request('http://localhost/api/whatsapp/webhook', {
        method: 'POST',
        headers: { 'x-hub-signature-256': sign(bodyA, 'secret-a') },
        body: bodyA,
      }),
    )
    expect(resA.status).toBe(200)

    const bodyB = makePayload('phone-b')
    const resB = await POST(
      new Request('http://localhost/api/whatsapp/webhook', {
        method: 'POST',
        headers: { 'x-hub-signature-256': sign(bodyB, 'secret-b') },
        body: bodyB,
      }),
    )
    expect(resB.status).toBe(200)
  })

  it("rejects with 401 when account A's payload is signed with account B's secret", async () => {
    const bodyA = makePayload('phone-a')
    const res = await POST(
      new Request('http://localhost/api/whatsapp/webhook', {
        method: 'POST',
        headers: { 'x-hub-signature-256': sign(bodyA, 'secret-b') },
        body: bodyA,
      }),
    )
    expect(res.status).toBe(401)
  })

  it('rejects with 401 when one payload contains entries for accounts with different secrets', async () => {
    const mixedBody = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-1',
          changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: 'phone-a' }, messages: [] } }],
        },
        {
          id: 'waba-2',
          changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: 'phone-b' }, messages: [] } }],
        },
      ],
    })
    const res = await POST(
      new Request('http://localhost/api/whatsapp/webhook', {
        method: 'POST',
        headers: { 'x-hub-signature-256': sign(mixedBody, 'secret-a') },
        body: mixedBody,
      }),
    )
    expect(res.status).toBe(401)
  })
})
