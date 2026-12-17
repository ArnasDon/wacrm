import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { log } from '@/lib/observability/log'
import type { WhatsAppMessage } from './webhook-processing'

const fromCalls: string[] = []
const tableRows = new Map<string, unknown[]>()
const insertedMessages: unknown[] = []
const { recordReferralTouch } = vi.hoisted(() => ({ recordReferralTouch: vi.fn(async () => null) }))

function chainable(table: string, result: { data: unknown; error: unknown }) {
  // Minimal stand-in for a supabase-js PostgrestFilterBuilder: chainable,
  // and awaitable (thenable) at any point in the chain, matching how the
  // real query builder is used without a trailing `.maybeSingle()`.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const obj: any = {
    then(resolve: (v: typeof result) => void) {
      resolve(result)
    },
  }
  for (const m of ['select', 'eq', 'order', 'limit', 'in', 'like', 'not', 'update', 'delete']) {
    obj[m] = () => obj
  }
  obj.insert = (row: unknown) => {
    if (table === 'messages') insertedMessages.push(row)
    return obj
  }
  const one = async () => (Array.isArray(result.data) && result.data.length ? { ...result, data: result.data[0] } : result)
  obj.maybeSingle = one
  obj.single = one
  return obj
}

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      fromCalls.push(table)
      return chainable(table, { data: tableRows.get(table) ?? [], error: null })
    },
    async rpc(name: string, args: Record<string, unknown>) {
      if (name === 'record_inbound_message') {
        insertedMessages.push({
          conversation_id: args.p_conversation,
          message_id: args.p_wamid,
          content_type: args.p_content_type,
          content_text: args.p_content_text,
          media_url: args.p_media_url,
        })
      }
      return { data: false, error: null }
    },
  }),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'test-token' }))
vi.mock('@/lib/whatsapp/meta-api', () => ({ getMediaUrl: vi.fn(async () => ({})) }))
vi.mock('@/lib/attribution/capture', async (original) => ({
  ...(await original<typeof import('@/lib/attribution/capture')>()),
  recordReferralTouch,
}))
vi.mock('@/lib/attribution/tracked-links', () => ({ captureTrackedLinkTouch: vi.fn(async () => null) }))
vi.mock('@/lib/flows/engine', () => ({ dispatchInboundToFlows: vi.fn(async () => ({ consumed: false })) }))
vi.mock('@/lib/automations/engine', () => ({ runAutomationsForTrigger: vi.fn(async () => {}) }))
vi.mock('@/lib/ai/auto-reply', () => ({ dispatchInboundToAiReply: vi.fn(async () => {}) }))
vi.mock('@/lib/ai/commercial-intake', () => ({ isCommercialIntake: vi.fn(async () => false) }))
vi.mock('@/lib/push/deliver', () => ({ sendAccountPush: vi.fn(async () => {}) }))
vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: vi.fn(async () => {}) }))

const { processWebhook, matchContactForMessage } = await import(
  './webhook-processing'
)

function messageEntryBody(phoneNumberId: string, messages: WhatsAppMessage[] = [{
  id: 'wamid.1',
  from: '15550001111',
  timestamp: '1700000000',
  type: 'text',
  text: { body: 'hi' },
}]) {
  return {
    entry: [
      {
        id: 'entry-1',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '+1', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: 'Test' }, wa_id: '15550001111' }],
              messages,
            },
          },
        ],
      },
    ],
  }
}

beforeEach(() => {
  fromCalls.length = 0
  insertedMessages.length = 0
  tableRows.clear()
  recordReferralTouch.mockClear()
})

afterEach(() => vi.restoreAllMocks())

describe('processWebhook — entry authorization gate', () => {
  it('never resolves the entry’s whatsapp_config when isEntryAuthorized rejects it', async () => {
    await processWebhook(messageEntryBody('PNID-VICTIM'), {
      isEntryAuthorized: async () => false,
    })

    expect(fromCalls).not.toContain('whatsapp_config')
  })

  it('proceeds to resolve whatsapp_config when isEntryAuthorized clears the entry', async () => {
    await processWebhook(messageEntryBody('PNID-A'), {
      isEntryAuthorized: async () => true,
    })

    expect(fromCalls).toContain('whatsapp_config')
  })

  it('proceeds unconditionally when no authorization hook is given (the legacy shared-secret route)', async () => {
    await processWebhook(messageEntryBody('PNID-A'))

    expect(fromCalls).toContain('whatsapp_config')
  })

  it('still resolves the config when the payload carries no contacts array', async () => {
    // The name is the only thing `contacts` ever provided; the sender's
    // number comes from `messages[].from`. A missing/empty `contacts`
    // used to drop the whole entry — a real customer message lost.
    const body = messageEntryBody('PNID-A')
    delete (body.entry[0].changes[0].value as { contacts?: unknown }).contacts

    await processWebhook(body)

    expect(fromCalls).toContain('whatsapp_config')
  })
})

describe('processWebhook — unsupported WhatsApp messages', () => {
  const notice: WhatsAppMessage = {
    id: 'wamid.notice',
    from: '15550001111',
    timestamp: '1700000000',
    type: 'unsupported',
    unsupported: { type: 'album' },
    errors: [{ code: 131051 }],
  }

  beforeEach(() => {
    tableRows.set('whatsapp_config', [{ account_id: 'account-1', user_id: 'owner-1', access_token: 'encrypted' }])
    tableRows.set('contacts', [{ id: 'contact-1', phone: notice.from, name: 'Test' }])
    tableRows.set('conversations', [{ id: 'conversation-1' }])
  })

  it('records the diagnostic and inserts the attached images as independent messages', async () => {
    const logger = vi.spyOn(log, 'event').mockImplementation(() => {})
    const images: WhatsAppMessage[] = ['first', 'second'].map((id) => ({
      id: `wamid.${id}`, from: notice.from, timestamp: '1700000001',
      type: 'image', image: { id, mime_type: 'image/jpeg' },
    }))

    await processWebhook(messageEntryBody('PNID-A', [notice, ...images]))

    const unsupported = logger.mock.calls.filter(([name]) => name === 'message.unsupported')
    expect(unsupported).toEqual([['message.unsupported', {
      accountId: 'account-1', wamid: 'wamid.notice', subtype: 'album', code: 131051,
    }]])
    expect(insertedMessages).toEqual(images.map((image) => expect.objectContaining({
      conversation_id: 'conversation-1',
      message_id: image.id,
      content_type: 'image',
      media_url: `/api/whatsapp/media/${image.image?.id}`,
    })))
  })

  it('keeps the existing unsupported notice when Meta gives no subtype', async () => {
    const logger = vi.spyOn(log, 'event').mockImplementation(() => {})

    await processWebhook(messageEntryBody('PNID-A', [{ ...notice, unsupported: undefined }]))

    expect(logger).toHaveBeenCalledWith('message.unsupported', expect.objectContaining({
      subtype: null, code: 131051,
    }))
    expect(insertedMessages).toEqual([expect.objectContaining({
      message_id: notice.id,
      content_text: '[Unsupported message type: unsupported]',
    })])
  })

  it('captures a referral on an album notice without inserting a message', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const referral = { source_type: 'ad', source_id: '123' }

    await processWebhook(messageEntryBody('PNID-A', [{ ...notice, referral }]))

    expect(recordReferralTouch).toHaveBeenCalledWith(expect.objectContaining({
      accountId: 'account-1', contactId: 'contact-1', wamid: notice.id, referral,
    }))
    expect(insertedMessages).toEqual([])
  })
})

describe('matchContactForMessage', () => {
  const tatiana = { profile: { name: 'Tatiana Vasquez' }, wa_id: '51987654321' }
  const bruno = { profile: { name: 'Bruno Diaz' }, wa_id: '51911223344' }

  it('pairs by wa_id, not by position', () => {
    // Meta sends one contacts entry per unique SENDER, so a batch of
    // three messages from two people has only two contacts. Index 2 is
    // past the end — the old `contacts[i] || contacts[0]` handed this
    // message Tatiana's name.
    const contacts = [tatiana, bruno]

    expect(matchContactForMessage(contacts, { from: '51911223344' }, 2)).toBe(
      bruno,
    )
  })

  it('does not mis-pair when the arrays happen to be the same length', () => {
    // Same length, opposite order — positional pairing looks correct
    // right up until it silently swaps two customers' names.
    const contacts = [bruno, tatiana]

    expect(matchContactForMessage(contacts, { from: '51987654321' }, 0)).toBe(
      tatiana,
    )
  })

  it('tolerates trunk-prefix variance between from and wa_id', () => {
    const mx = { profile: { name: 'Ana' }, wa_id: '5215512345678' }

    expect(matchContactForMessage([mx], { from: '525512345678' }, 0)).toBe(mx)
  })

  it('falls back to the positional guess when no wa_id matches', () => {
    // Undocumented payload shape: keep the old behaviour rather than
    // dropping a message we can still store.
    const contacts = [tatiana, bruno]

    expect(matchContactForMessage(contacts, { from: '51999999999' }, 1)).toBe(
      bruno,
    )
  })

  it('still resolves a contact when `from` is missing entirely', () => {
    // The incident shape: `messages[].from` absent, `contacts[]` intact.
    // Positional lookup is all that is left, and it has to keep working
    // — it is what lets processMessage recover the number from `wa_id`
    // instead of writing a contact with an empty phone.
    expect(matchContactForMessage([tatiana], { from: undefined }, 0)).toBe(
      tatiana,
    )
    expect(matchContactForMessage([tatiana], { from: '' }, 0)).toBe(tatiana)
  })

  it('pairs by user id when the number is withheld', () => {
    const rosa = { profile: { name: 'Rosa' }, user_id: 'PE.1' }

    expect(
      matchContactForMessage([bruno, rosa], { from_user_id: 'PE.1' }, 0),
    ).toBe(rosa)
  })

  it('never lends a withheld sender someone else’s entry', () => {
    const rosa = { profile: { name: 'Rosa' }, user_id: 'PE.1' }

    expect(
      matchContactForMessage([bruno, tatiana], { from_user_id: 'PE.1' }, 0),
    ).toBe(undefined)
    expect(matchContactForMessage([rosa], { from_user_id: 'PE.2' }, 0)).toBe(
      undefined,
    )
  })

  it('returns undefined for an absent contacts array', () => {
    expect(matchContactForMessage(undefined, { from: '51987654321' }, 0)).toBe(
      undefined,
    )
    expect(matchContactForMessage([], { from: '51987654321' }, 0)).toBe(
      undefined,
    )
  })
})
