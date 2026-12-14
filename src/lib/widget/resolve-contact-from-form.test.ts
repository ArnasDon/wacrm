import { describe, expect, it } from 'vitest'
import { resolveContactFromForm } from './resolve-contact-from-form'

type Row = Record<string, unknown>

/**
 * Minimal thenable query builder that supports the chains used by
 * resolveContactFromForm: select/eq/neq/maybeSingle and update/eq/delete.
 */
function makeDb(tables: Record<string, Row[]>) {
  function from(table: string) {
    const rows = () => tables[table] ?? []
    const filters: Array<(r: Row) => boolean> = []
    let mode: 'select' | 'update' | 'delete' = 'select'
    let patch: Row | null = null

    const matched = () => rows().filter((r) => filters.every((f) => f(r)))

    const builder: {
      select: () => typeof builder
      eq: (col: string, val: unknown) => typeof builder
      neq: (col: string, val: unknown) => typeof builder
      update: (p: Row) => typeof builder
      delete: () => typeof builder
      maybeSingle: () => Promise<{ data: Row | null; error: null }>
      then: Promise<{ data: null; error: null }>['then']
    } = {
      select() {
        mode = 'select'
        return builder
      },
      eq(col, val) {
        filters.push((r) => r[col] === val)
        return builder
      },
      neq(col, val) {
        filters.push((r) => r[col] !== val)
        return builder
      },
      update(p) {
        mode = 'update'
        patch = p
        return builder
      },
      delete() {
        mode = 'delete'
        return builder
      },
      async maybeSingle() {
        return { data: matched()[0] ?? null, error: null }
      },
      then(onFulfilled, onRejected) {
        return (async () => {
          const hits = matched()
          if (mode === 'update' && patch) {
            for (const row of hits) Object.assign(row, patch)
          }
          if (mode === 'delete') {
            const keep = new Set(hits)
            tables[table] = rows().filter((r) => !keep.has(r))
          }
          return { data: null, error: null }
        })().then(onFulfilled, onRejected)
      },
    }

    return builder
  }

  return { from }
}

describe('resolveContactFromForm', () => {
  it('updates the current contact when phone is free', async () => {
    const tables: Record<string, Row[]> = {
      contacts: [
        {
          id: 'c1',
          account_id: 'a1',
          name: 'Website visitor',
          email: null,
          phone: '',
          phone_normalized: '',
          website_visitor_key: 'wv_a',
        },
      ],
      conversations: [{ id: 'conv1', account_id: 'a1', contact_id: 'c1' }],
      website_visitor_sessions: [
        { id: 's1', contact_id: 'c1', conversation_id: 'conv1' },
      ],
      messages: [],
      enquiries: [],
    }

    const result = await resolveContactFromForm(makeDb(tables) as never, {
      accountId: 'a1',
      sessionId: 's1',
      currentContactId: 'c1',
      currentConversationId: 'conv1',
      name: 'Kavya',
      phone: '9876543210',
      email: 'k@x.com',
    })

    expect(result.merged).toBe(false)
    expect(result.contactId).toBe('c1')
    expect(tables.contacts[0].phone).toBe('9876543210')
    expect(tables.contacts[0].name).toBe('Kavya')
  })

  it('merges into an existing phone contact', async () => {
    const tables: Record<string, Row[]> = {
      contacts: [
        {
          id: 'anon',
          account_id: 'a1',
          name: 'Website visitor',
          email: null,
          phone: '',
          phone_normalized: '',
          website_visitor_key: 'wv_new',
        },
        {
          id: 'surv',
          account_id: 'a1',
          name: 'Manohar Dani',
          email: 'digitalmanohar@gmail.com',
          phone: '9000067365',
          phone_normalized: '9000067365',
          website_visitor_key: 'wv_old',
        },
      ],
      conversations: [
        { id: 'conv-anon', account_id: 'a1', contact_id: 'anon' },
        { id: 'conv-surv', account_id: 'a1', contact_id: 'surv' },
      ],
      website_visitor_sessions: [
        { id: 's1', contact_id: 'anon', conversation_id: 'conv-anon' },
      ],
      messages: [
        {
          id: 'm1',
          conversation_id: 'conv-anon',
          content_text: 'AI Chatbots',
        },
      ],
      enquiries: [],
    }

    const result = await resolveContactFromForm(makeDb(tables) as never, {
      accountId: 'a1',
      sessionId: 's1',
      currentContactId: 'anon',
      currentConversationId: 'conv-anon',
      name: 'Manohar Dani',
      phone: '9000067365',
      email: 'digitalmanohar@gmail.com',
    })

    expect(result.merged).toBe(true)
    expect(result.contactId).toBe('surv')
    expect(result.conversationId).toBe('conv-surv')
    expect(result.previousContactId).toBe('anon')
    expect(tables.messages[0].conversation_id).toBe('conv-surv')
    expect(
      tables.contacts.find((c) => c.id === 'surv')?.website_visitor_key,
    ).toBe('wv_new')
    expect(tables.contacts.some((c) => c.id === 'anon')).toBe(false)
  })
})
