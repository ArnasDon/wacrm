import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({
  dispatchInboundToFlows: vi.fn(),
  resumeAwaitingReply: vi.fn(),
  runAutomationsForTrigger: vi.fn(),
  dispatchInboundToAiReply: vi.fn(),
  dispatchWebhookEvent: vi.fn(),
  applyMessageStatus: vi.fn(),
  applyBroadcastRecipientStatus: vi.fn(),
  flagBroadcastReply: vi.fn(),
  findExistingContact: vi.fn(),
  state: {
    messageUpsertResult: [{ id: 'msg-1' }] as { id: string }[],
    lookupMessage: null as { id: string } | null,
    conversation: {
      id: 'conv-1',
      status: 'open',
      first_inbound_at: '2026-01-01T00:00:00.000Z',
    } as Record<string, unknown> | null,
    upserts: [] as { row: Record<string, unknown>; options: unknown }[],
    rpcs: [] as { name: string; args: Record<string, unknown> }[],
    contactInserts: [] as Record<string, unknown>[],
    contactUpdates: [] as Record<string, unknown>[],
    reactionUpserts: [] as { row: Record<string, unknown>; options: unknown }[],
    reactionDeletes: [] as string[],
    conversationUpdates: [] as Record<string, unknown>[],
  },
}))

vi.mock('@/lib/automations/engine', () => ({
  runAutomationsForTrigger: h.runAutomationsForTrigger,
  resumeAwaitingReply: h.resumeAwaitingReply,
}))
vi.mock('@/lib/flows/engine', () => ({
  dispatchInboundToFlows: h.dispatchInboundToFlows,
}))
vi.mock('@/lib/ai/auto-reply', () => ({
  dispatchInboundToAiReply: h.dispatchInboundToAiReply,
}))
vi.mock('@/lib/webhooks/deliver', () => ({
  dispatchWebhookEvent: h.dispatchWebhookEvent,
}))
vi.mock('@/lib/contacts/dedupe', () => ({
  findExistingContact: h.findExistingContact,
  isUniqueViolation: () => false,
}))
vi.mock('./message-status-sync', () => ({
  applyMessageStatus: h.applyMessageStatus,
}))
vi.mock('./broadcast-recipient-webhook', () => ({
  applyBroadcastRecipientStatus: h.applyBroadcastRecipientStatus,
  flagBroadcastReply: h.flagBroadcastReply,
}))

import { processInboundEvent, processStatusUpdate } from './inbound-pipeline'
import type {
  NormalizedInboundMessageEvent,
  NormalizedInboundReactionEvent,
  NormalizedStatusEvent,
} from './events'

function makeDb(): SupabaseClient {
  return {
    from(table: string) {
      switch (table) {
        case 'contacts':
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
            }),
            update: (patch: Record<string, unknown>) => {
              h.state.contactUpdates.push(patch)
              return {
                eq: () => ({
                  select: () => ({
                    maybeSingle: async () => ({ data: null, error: null }),
                  }),
                }),
              }
            },
            insert: (row: Record<string, unknown>) => {
              h.state.contactInserts.push(row)
              return {
                select: () => ({
                  single: async () => ({
                    data: { id: 'contact-new', ...row },
                    error: null,
                  }),
                }),
              }
            },
          }
        case 'conversations':
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  order: () => ({
                    limit: async () => ({
                      data: h.state.conversation ? [h.state.conversation] : [],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
            insert: (row: Record<string, unknown>) => ({
              select: () => ({
                single: async () => ({
                  data: { id: 'conv-new', ...row },
                  error: null,
                }),
              }),
            }),
            update: (patch: Record<string, unknown>) => {
              h.state.conversationUpdates.push(patch)
              const chain = {
                eq: () => chain,
                is: () => ({
                  select: async () => ({
                    data: h.state.conversation?.first_inbound_at
                      ? []
                      : [{ id: h.state.conversation?.id ?? 'conv-1' }],
                    error: null,
                  }),
                }),
                then: (resolve: (r: { error: null }) => unknown) =>
                  resolve({ error: null }),
              }
              return chain
            },
          }
        case 'messages':
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: h.state.lookupMessage,
                    error: null,
                  }),
                }),
              }),
            }),
            upsert: (row: Record<string, unknown>, options: unknown) => {
              h.state.upserts.push({ row, options })
              return {
                select: async () => ({
                  data: h.state.messageUpsertResult,
                  error: null,
                }),
              }
            },
          }
        case 'message_reactions':
          return {
            delete: () => {
              const filters: string[] = []
              const chain = {
                eq: (_column: string, value: string) => {
                  filters.push(value)
                  return chain
                },
                then: (resolve: (r: { error: null }) => unknown) => {
                  h.state.reactionDeletes.push(filters.join('|'))
                  return resolve({ error: null })
                },
              }
              return chain
            },
            upsert: async (row: Record<string, unknown>, options: unknown) => {
              h.state.reactionUpserts.push({ row, options })
              return { error: null }
            },
          }
        default:
          throw new Error(`unexpected table: ${table}`)
      }
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      h.state.rpcs.push({ name, args })
      return { data: null, error: null }
    },
  } as unknown as SupabaseClient
}

function messageEvent(
  overrides: Partial<NormalizedInboundMessageEvent> = {}
): NormalizedInboundMessageEvent {
  return {
    kind: 'message',
    provider: 'baileys',
    accountId: 'acc-1',
    configOwnerUserId: 'user-1',
    providerMessageId: '3EB0ABC123',
    providerMessageKey: {
      remoteJid: '15551230000@s.whatsapp.net',
      id: '3EB0ABC123',
      fromMe: false,
    },
    timestamp: 1700000000,
    rawType: 'text',
    contentType: 'text',
    identity: {
      phone: '15551230000',
      waUserId: null,
      waParentUserId: null,
      waUsername: null,
      name: 'Ada',
    },
    contentText: 'hello',
    mediaUrl: null,
    mediaType: null,
    interactiveReplyId: null,
    errorCode: null,
    errorTitle: null,
    errorDetails: null,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  h.state.messageUpsertResult = [{ id: 'msg-1' }]
  h.state.lookupMessage = null
  h.state.conversation = {
    id: 'conv-1',
    status: 'open',
    first_inbound_at: '2026-01-01T00:00:00.000Z',
  }
  h.state.upserts = []
  h.state.rpcs = []
  h.state.contactInserts = []
  h.state.contactUpdates = []
  h.state.reactionUpserts = []
  h.state.reactionDeletes = []
  h.state.conversationUpdates = []
  h.findExistingContact.mockResolvedValue({
    id: 'contact-1',
    name: 'Ada',
    phone: '15551230000',
  })
  h.dispatchInboundToFlows.mockResolvedValue({ consumed: false })
  h.resumeAwaitingReply.mockResolvedValue(false)
  h.runAutomationsForTrigger.mockResolvedValue(undefined)
  h.dispatchInboundToAiReply.mockResolvedValue(undefined)
  h.dispatchWebhookEvent.mockResolvedValue(undefined)
  h.applyMessageStatus.mockResolvedValue([])
  h.applyBroadcastRecipientStatus.mockResolvedValue('skipped')
  h.flagBroadcastReply.mockResolvedValue('skipped')
})

describe('inbound pipeline: normalized message events', () => {
  it('persists a Baileys message with its provider + key and fans out downstream', async () => {
    const db = makeDb()
    await processInboundEvent(db, messageEvent())

    expect(h.state.upserts).toHaveLength(1)
    expect(h.state.upserts[0].options).toMatchObject({
      onConflict: 'conversation_id,message_id',
      ignoreDuplicates: true,
    })
    expect(h.state.upserts[0].row).toMatchObject({
      conversation_id: 'conv-1',
      sender_type: 'customer',
      content_type: 'text',
      content_text: 'hello',
      media_url: null,
      media_type: null,
      message_id: '3EB0ABC123',
      status: 'delivered',
      created_at: '2023-11-14T22:13:20.000Z',
      reply_to_message_id: null,
      interactive_reply_id: null,
      error_code: null,
      error_title: null,
      error_details: null,
      provider: 'baileys',
      whatsapp_message_key: {
        remoteJid: '15551230000@s.whatsapp.net',
        id: '3EB0ABC123',
        fromMe: false,
      },
    })

    expect(h.state.rpcs).toEqual([
      {
        name: 'bump_conversation_on_inbound',
        args: { p_conversation_id: 'conv-1', p_last_message_text: 'hello' },
      },
    ])
    expect(h.dispatchInboundToFlows).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acc-1',
        userId: 'user-1',
        contactId: 'contact-1',
        conversationId: 'conv-1',
        message: {
          kind: 'text',
          text: 'hello',
          meta_message_id: '3EB0ABC123',
        },
      })
    )
    const triggers = h.runAutomationsForTrigger.mock.calls.map(
      (call) => (call[0] as { triggerType: string }).triggerType
    )
    expect(triggers).toEqual(['new_message_received', 'keyword_match'])
    expect(h.dispatchInboundToAiReply).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acc-1',
        conversationId: 'conv-1',
        contactId: 'contact-1',
        configOwnerUserId: 'user-1',
        inboundMessageId: '3EB0ABC123',
      })
    )
    expect(h.dispatchWebhookEvent).toHaveBeenCalledWith(
      db,
      'acc-1',
      'message.received',
      {
        conversation_id: 'conv-1',
        contact_id: 'contact-1',
        whatsapp_message_id: '3EB0ABC123',
        content_type: 'text',
        text: 'hello',
      }
    )
  })

  it('stamps Cloud API rows with provider cloud_api and a null key', async () => {
    const event = messageEvent({ provider: 'cloud_api', providerMessageKey: undefined })
    await processInboundEvent(makeDb(), event)

    expect(h.state.upserts[0].row).toMatchObject({
      provider: 'cloud_api',
      whatsapp_message_key: null,
    })
  })

  it('treats a replayed delivery as a no-op', async () => {
    h.state.messageUpsertResult = []
    await processInboundEvent(makeDb(), messageEvent())

    expect(h.state.upserts).toHaveLength(1)
    expect(h.state.rpcs).toHaveLength(0)
    expect(h.dispatchInboundToFlows).not.toHaveBeenCalled()
    expect(h.runAutomationsForTrigger).not.toHaveBeenCalled()
    expect(h.dispatchInboundToAiReply).not.toHaveBeenCalled()
    expect(h.dispatchWebhookEvent).not.toHaveBeenCalled()
  })

  it('drops a delivery with neither a phone nor a BSUID', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await processInboundEvent(
        makeDb(),
        messageEvent({
          identity: {
            phone: '',
            waUserId: null,
            waParentUserId: null,
            waUsername: null,
            name: '',
          },
        })
      )
      expect(h.state.contactInserts).toHaveLength(0)
      expect(h.state.upserts).toHaveLength(0)
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('neither a phone number nor a BSUID'),
        '3EB0ABC123'
      )
    } finally {
      error.mockRestore()
    }
  })

  it('routes interactive replies to flows and the interactive_reply trigger', async () => {
    await processInboundEvent(
      makeDb(),
      messageEvent({
        rawType: 'button',
        contentType: 'interactive',
        contentText: 'Yes',
        interactiveReplyId: 'btn-1',
      })
    )

    expect(h.dispatchInboundToFlows).toHaveBeenCalledWith(
      expect.objectContaining({
        message: {
          kind: 'interactive_reply',
          reply_id: 'btn-1',
          reply_title: 'Yes',
          meta_message_id: '3EB0ABC123',
        },
      })
    )
    const triggers = h.runAutomationsForTrigger.mock.calls.map(
      (call) => (call[0] as { triggerType: string }).triggerType
    )
    expect(triggers).toContain('interactive_reply')
    expect(h.dispatchInboundToAiReply).not.toHaveBeenCalled()
  })

  it('uses the raw type for the conversation preview when there is no text', async () => {
    await processInboundEvent(
      makeDb(),
      messageEvent({
        rawType: 'image',
        contentType: 'image',
        contentText: null,
        mediaUrl: '/api/media/chat-media/account-acc-1/inbound/photo.jpg',
        mediaType: 'image/jpeg',
      })
    )

    expect(h.state.rpcs[0].args.p_last_message_text).toBe('[image]')
    expect(h.state.upserts[0].row).toMatchObject({
      content_type: 'image',
      media_url: '/api/media/chat-media/account-acc-1/inbound/photo.jpg',
      media_type: 'image/jpeg',
    })
  })

  it('emits conversation.created and relationship triggers for a brand-new thread', async () => {
    h.state.conversation = null
    h.findExistingContact.mockResolvedValue(null)

    await processInboundEvent(makeDb(), messageEvent())

    expect(h.state.contactInserts).toHaveLength(1)
    const eventNames = h.dispatchWebhookEvent.mock.calls.map((call) => call[2])
    expect(eventNames).toEqual(['conversation.created', 'message.received'])
    const triggers = h.runAutomationsForTrigger.mock.calls.map(
      (call) => (call[0] as { triggerType: string }).triggerType
    )
    expect(triggers).toEqual([
      'first_inbound_message',
      'new_contact_created',
      'new_message_received',
      'keyword_match',
    ])
  })

  it('suppresses content triggers and AI when a waiting automation took the reply', async () => {
    h.resumeAwaitingReply.mockResolvedValue(true)
    await processInboundEvent(makeDb(), messageEvent())

    const triggers = h.runAutomationsForTrigger.mock.calls.map(
      (call) => (call[0] as { triggerType: string }).triggerType
    )
    expect(triggers).toEqual([])
    expect(h.dispatchInboundToAiReply).not.toHaveBeenCalled()
  })
})

describe('inbound pipeline: normalized reaction events', () => {
  function reactionEvent(
    overrides: Partial<NormalizedInboundReactionEvent> = {}
  ): NormalizedInboundReactionEvent {
    return {
      kind: 'reaction',
      provider: 'baileys',
      accountId: 'acc-1',
      configOwnerUserId: 'user-1',
      providerMessageId: '3EB0REACT',
      timestamp: 1700000000,
      identity: {
        phone: '15551230000',
        waUserId: null,
        waParentUserId: null,
        waUsername: null,
        name: 'Ada',
      },
      targetProviderMessageId: 'wamid.TARGET',
      emoji: '👍',
      ...overrides,
    }
  }

  it('upserts a customer reaction against the target message', async () => {
    h.state.lookupMessage = { id: 'msg-uuid' }
    await processInboundEvent(makeDb(), reactionEvent())

    expect(h.state.reactionUpserts).toHaveLength(1)
    expect(h.state.reactionUpserts[0]).toEqual({
      row: {
        message_id: 'msg-uuid',
        conversation_id: 'conv-1',
        actor_type: 'customer',
        actor_id: 'contact-1',
        emoji: '👍',
      },
      options: { onConflict: 'message_id,actor_type,actor_id' },
    })
    // Reactions never become messages.
    expect(h.state.upserts).toHaveLength(0)
    expect(h.dispatchWebhookEvent).not.toHaveBeenCalled()
  })

  it('deletes the reaction when the emoji is empty', async () => {
    h.state.lookupMessage = { id: 'msg-uuid' }
    await processInboundEvent(makeDb(), reactionEvent({ emoji: '' }))

    expect(h.state.reactionUpserts).toHaveLength(0)
    expect(h.state.reactionDeletes).toEqual(['msg-uuid|customer|contact-1'])
  })

  it('skips a reaction whose target message we never received', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await processInboundEvent(makeDb(), reactionEvent())
      expect(h.state.reactionUpserts).toHaveLength(0)
      expect(h.state.reactionDeletes).toHaveLength(0)
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('reaction target message not found'),
        'wamid.TARGET'
      )
    } finally {
      warn.mockRestore()
    }
  })
})

describe('inbound pipeline: normalized status events', () => {
  const FAILED: NormalizedStatusEvent = {
    kind: 'status',
    provider: 'cloud_api',
    accountId: 'acc-1',
    providerMessageId: 'wamid.OUT1',
    status: 'failed',
    timestamp: '1700000100',
    failure: {
      code: 131049,
      title: 'Not delivered',
      details: 'Healthy ecosystem engagement',
    },
  }

  it('applies the status to messages, broadcast recipients and public webhooks', async () => {
    h.applyMessageStatus.mockResolvedValue([
      { id: 'msg-1', conversation_id: 'conv-1' },
    ])

    const db = makeDb()
    await processInboundEvent(db, FAILED)

    expect(h.applyMessageStatus).toHaveBeenCalledWith(db, 'acc-1', {
      wamid: 'wamid.OUT1',
      status: 'failed',
      failure: FAILED.failure,
      statusAt: new Date(1700000100 * 1000).toISOString(),
    })
    expect(h.applyBroadcastRecipientStatus).toHaveBeenCalledWith(db, 'acc-1', {
      whatsappMessageId: 'wamid.OUT1',
      status: 'failed',
      occurredAt: new Date(1700000100 * 1000).toISOString(),
      failure: FAILED.failure,
    })
    expect(h.dispatchWebhookEvent).toHaveBeenCalledWith(
      db,
      'acc-1',
      'message.status_updated',
      {
        whatsapp_message_id: 'wamid.OUT1',
        conversation_id: 'conv-1',
        status: 'failed',
      }
    )
  })

  it('logs the failure reason once with wamid, code, title and details', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await processStatusUpdate(makeDb(), FAILED)
      expect(warn).toHaveBeenCalledTimes(1)
      const line = String(warn.mock.calls[0][0])
      expect(line).toContain('wamid.OUT1')
      expect(line).toContain('131049')
      expect(line).toContain('Not delivered')
      expect(line).toContain('Healthy ecosystem engagement')
    } finally {
      warn.mockRestore()
    }
  })

  it('still logs a failure but skips DB work when the number belongs to no account', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await processStatusUpdate(makeDb(), { ...FAILED, accountId: null })
      expect(warn).toHaveBeenCalledTimes(1)
      expect(h.applyMessageStatus).not.toHaveBeenCalled()
      expect(h.applyBroadcastRecipientStatus).not.toHaveBeenCalled()
      expect(h.dispatchWebhookEvent).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it('leaves failure null on a delivered status and skips the warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await processStatusUpdate(makeDb(), {
        ...FAILED,
        status: 'delivered',
        failure: null,
      })
      expect(warn).not.toHaveBeenCalled()
      expect(h.applyMessageStatus.mock.calls[0][2]).toMatchObject({
        status: 'delivered',
        failure: null,
      })
    } finally {
      warn.mockRestore()
    }
  })
})
