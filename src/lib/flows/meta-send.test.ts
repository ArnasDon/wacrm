import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeTables } from './fake-db.test-helper'

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  failingTables: new Set<string>(),
  sendText: vi.fn<(args: { to: string }) => Promise<{ messageId: string }>>(
    async () => ({ messageId: 'wamid.text' }),
  ),
  sendMedia: vi.fn(async () => ({ messageId: 'wamid.media' })),
  sendButtons: vi.fn(async () => ({ messageId: 'wamid.buttons' })),
}))

vi.mock('./admin-client', async () => {
  const { createFakeDb } = await import('./fake-db.test-helper')
  return {
    supabaseAdmin: () => {
      const db = createFakeDb(h.tables as FakeTables, h.failingTables)
      return {
        ...db,
        from: (table: string) => {
          const b = db.from(table)
          b.single = b.maybeSingle
          return b
        },
      }
    },
  }
})

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => `decrypted:${v}`,
}))

vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTextMessage: h.sendText,
  sendMediaMessage: h.sendMedia,
  sendInteractiveButtons: h.sendButtons,
  sendInteractiveList: vi.fn(),
}))

import { engineSendInteractiveButtons, engineSendMedia, engineSendText } from './meta-send'

const TARGET = { accountId: 'acct-1', userId: 'u-1', conversationId: 'cv-1', contactId: 'ct-1' }

function messages() {
  return h.tables.messages ?? []
}

function conversation() {
  return h.tables.conversations.find((c) => c.id === 'cv-1')!
}

beforeEach(() => {
  vi.clearAllMocks()
  h.failingTables.clear()
  h.tables = {
    contacts: [{ id: 'ct-1', account_id: 'acct-1', phone: '15551234567', wa_user_id: null }],
    conversations: [
      { id: 'cv-1', account_id: 'acct-1' },
      { id: 'cv-other', account_id: 'acct-2' },
    ],
    whatsapp_config: [{ account_id: 'acct-1', phone_number_id: 'pn-1', access_token: 'enc' }],
  }
})

describe('engineSendText', () => {
  it('sends to the contact, persists the bot row and updates the preview', async () => {
    const result = await engineSendText({ ...TARGET, text: 'Hello', aiGenerated: true })

    expect(result).toEqual({ whatsapp_message_id: 'wamid.text' })
    expect(h.sendText).toHaveBeenCalledWith({
      phoneNumberId: 'pn-1',
      accessToken: 'decrypted:enc',
      to: '15551234567',
      text: 'Hello',
    })
    expect(messages()).toHaveLength(1)
    expect(messages()[0]).toMatchObject({
      conversation_id: 'cv-1',
      sender_type: 'bot',
      content_type: 'text',
      content_text: 'Hello',
      message_id: 'wamid.text',
      status: 'sent',
      ai_generated: true,
    })
    expect(conversation().last_message_text).toBe('Hello')
  })

  it('retries the next phone variant on a recipient-not-allowed error and saves it', async () => {
    h.sendText
      .mockRejectedValueOnce(new Error('(#131030) Recipient phone number not in allowed list'))
      .mockResolvedValueOnce({ messageId: 'wamid.retry' })

    const result = await engineSendText({ ...TARGET, text: 'Hi' })

    expect(result).toEqual({ whatsapp_message_id: 'wamid.retry' })
    expect(h.sendText.mock.calls.map(([a]) => a.to)).toEqual(['15551234567', '105551234567'])
    expect(h.tables.contacts[0].phone).toBe('105551234567')
  })

  it('rethrows any other Meta error without trying more variants', async () => {
    h.sendText.mockRejectedValueOnce(new Error('Invalid OAuth access token'))

    await expect(engineSendText({ ...TARGET, text: 'Hi' })).rejects.toThrow('Invalid OAuth access token')
    expect(h.sendText).toHaveBeenCalledTimes(1)
    expect(h.tables.contacts[0].phone).toBe('15551234567')
    expect(messages()).toHaveLength(0)
  })

  it('refuses a contact from another account before calling Meta', async () => {
    h.tables.contacts[0].account_id = 'acct-2'

    await expect(engineSendText({ ...TARGET, text: 'Hi' })).rejects.toThrow(
      'contact not found for this account',
    )
    expect(h.sendText).not.toHaveBeenCalled()
  })

  it('refuses a conversation from another account before calling Meta', async () => {
    await expect(
      engineSendText({ ...TARGET, conversationId: 'cv-other', text: 'Hi' }),
    ).rejects.toThrow('conversation not found for this account')
    expect(h.sendText).not.toHaveBeenCalled()
    expect(messages()).toHaveLength(0)
  })

  it('reports a DB insert failure after Meta accepted the message', async () => {
    h.failingTables.add('messages')

    await expect(engineSendText({ ...TARGET, text: 'Hi' })).rejects.toThrow(
      'sent to Meta but DB insert failed: messages unavailable',
    )
    expect(h.sendText).toHaveBeenCalledTimes(1)
    expect(conversation().last_message_text).toBeUndefined()
  })
})

describe('engineSendMedia', () => {
  it('persists the media kind with a null caption and a [kind] preview', async () => {
    await engineSendMedia({ ...TARGET, kind: 'image', link: 'https://cdn.example.com/a.png' })

    expect(messages()[0]).toMatchObject({
      content_type: 'image',
      content_text: null,
      message_id: 'wamid.media',
    })
    expect(conversation().last_message_text).toBe('[image]')
  })
})

describe('engineSendInteractiveButtons', () => {
  it('persists the structured payload and previews the body text', async () => {
    const buttons = [
      { id: 'yes', title: 'Yes' },
      { id: 'no', title: 'No' },
    ]

    await engineSendInteractiveButtons({ ...TARGET, bodyText: 'Continue?', buttons, footerText: 'Reply below' })

    expect(messages()[0]).toMatchObject({
      content_type: 'interactive',
      content_text: 'Continue?',
      message_id: 'wamid.buttons',
      interactive_payload: { kind: 'buttons', body: 'Continue?', footer: 'Reply below', buttons },
    })
    expect(conversation().last_message_text).toBe('Continue?')
  })
})
