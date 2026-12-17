import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ---------------------------------------------------------------------------
// Tests for the `contact_id` send path (issue #296): sending an approved
// template to a single contact from the Contact detail view. The route must
// find-or-create the contact's conversation server-side, then run the normal
// send + persistence path — no inbound message required to bootstrap a thread.
// ---------------------------------------------------------------------------

// Records of what the route wrote, so we can assert the right rows landed.
const conversationInserts: Array<Record<string, unknown>> = []
const messageInserts: Array<Record<string, unknown>> = []

// Role the fake profile reports. `agent` is the minimum this route
// accepts; one test drops it to `viewer` to prove the guard bites.
let callerRole = 'agent'
let canWriteConversation = true

// Toggles for the per-test scenario.
let existingConversation: Record<string, unknown> | null = null
let contactRow: Record<string, unknown> | null = null
// A conversation created during the request becomes retrievable by id —
// the shared send core re-loads the conversation (with its contact) from
// just the id, so the mock must model insert-then-select-by-id.
let createdConversation: Record<string, unknown> | null = null

const CONTACT = {
  id: 'contact-1',
  account_id: 'acct-1',
  phone: '+15551234567',
}

// Chainable Supabase mock. A fresh builder per `.from()` call tracks whether
// `.insert()` ran so the terminal resolves to the inserted row for creates
// and the canned select row otherwise.
function makeSupabaseMock() {
  function builder(table: string) {
    let didInsert = false
    // Filters of this query. The double only returns a row that satisfies
    // every `.eq()`; answering by table alone hid a missing account filter
    // (TEST-004). What the filter does in Postgres is covered in src/test/db.
    const filters: Array<[string, unknown]> = []
    const matches = (row: Record<string, unknown> | null) =>
      row && filters.every(([column, value]) => row[column] === value) ? row : null

    const selectResult = () => {
      switch (table) {
        case 'profiles':
          // `account_role` matters since P0-SEC-02: the route resolves
          // the caller's role through withRoute, so a profile row
          // without one now fails the guard rather than the query.
          return {
            data: { account_id: 'acct-1', account_role: callerRole },
            error: null,
          }
        case 'accounts':
          return { data: { id: 'acct-1', name: 'Acme' }, error: null }
        case 'contacts':
          return { data: matches(contactRow), error: null }
        case 'conversations':
          // Once created this request, a by-id reload returns it (with
          // its contact); otherwise fall back to the canned existing row.
          return { data: matches(createdConversation ?? existingConversation), error: null }
        case 'whatsapp_config':
          return {
            data: {
              id: 'cfg-1',
              account_id: 'acct-1',
              phone_number_id: 'PNID-1',
              access_token: 'enc-token',
            },
            error: null,
          }
        case 'message_templates':
          return { data: null, error: null }
        default:
          return { data: null, error: null }
      }
    }

    const insertResult = () => {
      switch (table) {
        case 'conversations':
          return {
            data: {
              id: 'conv-new',
              account_id: 'acct-1',
              contact_id: 'contact-1',
              contact: CONTACT,
            },
            error: null,
          }
        case 'messages':
        case 'send_requests':
          return { data: { id: 'msg-1', created_at: '2026-12-16T12:00:00.123456+00:00' }, error: null }
        default:
          return { data: null, error: null }
      }
    }

    const terminal = () =>
      Promise.resolve(didInsert ? insertResult() : selectResult())

    const b: Record<string, unknown> = {}
    const chain = () => b
    for (const m of ['select', 'in', 'order', 'limit', 'update', 'delete']) {
      b[m] = vi.fn(chain)
    }
    b.eq = vi.fn((column: string, value: unknown) => {
      filters.push([column, value])
      return b
    })
    b.insert = vi.fn((payload: Record<string, unknown>) => {
      didInsert = true
      if (table === 'conversations') {
        conversationInserts.push(payload)
        createdConversation = {
          id: 'conv-new',
          account_id: 'acct-1',
          contact_id: 'contact-1',
          contact: CONTACT,
        }
      }
      if (table === 'messages') messageInserts.push(payload)
      return b
    })
    b.single = vi.fn(terminal)
    b.maybeSingle = vi.fn(terminal)
    b.then = (resolve: (v: unknown) => unknown) =>
      resolve(didInsert ? insertResult() : selectResult())
    return b
  }

  return {
    auth: {
      getUser: vi.fn(async () => ({
        // `email_confirmed_at` desde P0-SEC-08: getCurrentAccount
        // rechaza a quien no ha verificado su correo, así que un doble
        // sin este campo modela a un usuario que la app no aceptaría.
        data: { user: { id: 'user-1', email_confirmed_at: '2026-01-01T00:00:00Z' } },
        error: null,
      })),
    },
    from: vi.fn((table: string) => builder(table)),
    rpc: vi.fn(async (_fn: string, args: { target_permission: string }) => ({
      data: args.target_permission !== 'conversations.write' || canWriteConversation,
      error: null,
    })),
  }
}

let supabaseMock = makeSupabaseMock()

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => supabaseMock),
}))

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (['whatsapp_config', 'messages', 'send_requests'].includes(table)) return supabaseMock.from(table);
      const b: Record<string, unknown> = {}
      const chain = () => b
      for (const m of ['update', 'eq', 'select']) b[m] = vi.fn(chain)
      b.then = (resolve: (v: unknown) => unknown) =>
        resolve({ data: null, error: null })
      return b
    },
  }),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn(() => 'plaintext-token'),
  encrypt: vi.fn(() => 'enc-token'),
  isLegacyFormat: vi.fn(() => false),
}))

const { sendTemplateMessage } = vi.hoisted(() => ({
  sendTemplateMessage: vi.fn(async () => ({ messageId: 'wamid-1' })),
}))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTemplateMessage,
  sendTextMessage: vi.fn(),
  sendMediaMessage: vi.fn(),
}))

import { POST } from './route'

function postContactTemplate(overrides: Record<string, unknown> = {}) {
  return POST(
    new Request('http://localhost/api/whatsapp/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contact_id: 'contact-1',
        message_type: 'template',
        template_name: 'order_update',
        template_language: 'en_US',
        template_message_params: { body: ['Acme', '#1234'] },
        template_params: ['Acme', '#1234'],
        ...overrides,
      }),
    }),
  )
}

describe('POST /api/whatsapp/send — contact_id template path', () => {
  beforeEach(() => {
    conversationInserts.length = 0
    messageInserts.length = 0
    existingConversation = null
    createdConversation = null
    contactRow = CONTACT
    callerRole = 'agent'
    supabaseMock = makeSupabaseMock()
    sendTemplateMessage.mockClear()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('creates a conversation for a contact with none, then sends the template', async () => {
    const res = await postContactTemplate()
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.success).toBe(true)
    expect(json.whatsapp_message_id).toBe('wamid-1')
    // UX-001: la bandeja busca lo guardado con la hora de la base de datos.
    // The same time that was stored: the inbox orders the thread by it.
    expect(json).toMatchObject({ message_id: 'msg-1', created_at: expect.any(String) })
    expect(messageInserts[0]).toMatchObject({ created_at: json.created_at })

    // A conversation was created for this contact.
    expect(conversationInserts).toHaveLength(1)
    expect(conversationInserts[0]).toMatchObject({
      account_id: 'acct-1',
      contact_id: 'contact-1',
    })

    // The template was sent to the contact's number.
    expect(sendTemplateMessage).toHaveBeenCalledTimes(1)
    const args = (sendTemplateMessage.mock.calls[0] as unknown[])[0] as Record<
      string,
      unknown
    >
    // Meta wants the bare E.164 digits — sanitizePhoneForMeta strips the '+'.
    expect(args.to).toBe('15551234567')
    expect(args.templateName).toBe('order_update')

    // The outbound message was persisted under the new conversation.
    expect(messageInserts).toHaveLength(1)
    expect(messageInserts[0]).toMatchObject({
      conversation_id: 'conv-new',
      content_type: 'template',
      template_name: 'order_update',
      sender_type: 'agent',
    })
  })

  it('reuses an existing conversation instead of creating a duplicate', async () => {
    existingConversation = {
      id: 'conv-existing',
      account_id: 'acct-1',
      contact_id: 'contact-1',
      contact: CONTACT,
    }

    const res = await postContactTemplate()
    expect(res.status).toBe(200)

    expect(conversationInserts).toHaveLength(0)
    expect(messageInserts[0]).toMatchObject({ conversation_id: 'conv-existing', sender_id: 'user-1' })
  })

  it('404s when the contact is not in the caller account', async () => {
    contactRow = null

    const res = await postContactTemplate()
    const json = await res.json()

    expect(res.status).toBe(404)
    expect(json.error).toMatch(/contact not found/i)
    expect(sendTemplateMessage).not.toHaveBeenCalled()
  })

  it('404s when the contact exists but belongs to another account', async () => {
    contactRow = { ...CONTACT, account_id: 'acct-2' }

    const res = await postContactTemplate()

    expect(res.status).toBe(404)
    expect(sendTemplateMessage).not.toHaveBeenCalled()
  })

  it('404s for a conversation_id that belongs to another account', async () => {
    existingConversation = {
      id: 'conv-foreign',
      account_id: 'acct-2',
      contact_id: 'contact-9',
      contact: CONTACT,
    }

    const res = await POST(
      new Request('http://localhost/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversation_id: 'conv-foreign',
          message_type: 'text',
          content_text: 'hola',
        }),
      }),
    )

    expect(res.status).toBe(404)
    expect(messageInserts).toHaveLength(0)
  })

  it('blocks a supervisor immediately when conversation write access is revoked', async () => {
    callerRole = 'supervisor'
    canWriteConversation = false
    try {
      const res = await postContactTemplate()
      expect(res.status).toBe(403)
      expect(sendTemplateMessage).not.toHaveBeenCalled()
    } finally {
      canWriteConversation = true
    }
  })

  it('400s when neither conversation_id nor contact_id is provided', async () => {
    const res = await POST(
      new Request('http://localhost/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_type: 'template', template_name: 'x' }),
      }),
    )
    expect(res.status).toBe(400)
  })

  // P0-SEC-02. Until this route went through withRoute it authenticated
  // the caller and scoped the query by account, but never looked at the
  // role — so a viewer, whose whole definition is read-only, could send
  // a WhatsApp message to a customer.
  it('403s for a viewer, who may not send messages', async () => {
    callerRole = 'viewer'
    supabaseMock = makeSupabaseMock()

    const res = await POST(
      new Request('http://localhost/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact_id: CONTACT.id,
          message_type: 'template',
          template_name: 'welcome',
        }),
      }),
    )

    expect(res.status).toBe(403)
    // Y no llegó a hablar con Meta.
    expect(sendTemplateMessage).not.toHaveBeenCalled()
  })
})
