import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({
  sendTextMessage: vi.fn(async () => ({ messageId: 'wamid.text' })),
  sendMediaMessage: vi.fn(async () => ({ messageId: 'wamid.media' })),
  sendTemplateMessage: vi.fn(async () => ({ messageId: 'wamid.tpl' })),
  sendInteractiveButtons: vi.fn(async () => ({ messageId: 'wamid.btn' })),
  sendInteractiveList: vi.fn(async () => ({ messageId: 'wamid.list' })),
  sendReactionMessage: vi.fn(async () => ({ messageId: 'wamid.react' })),
  sendTypingIndicator: vi.fn(async () => undefined),
  decrypt: vi.fn((value: string) => `decrypted:${value}`),
  state: {
    config: null as Record<string, unknown> | null,
    adminQueries: [] as string[],
  },
}))

vi.mock('./meta-api', () => ({
  sendTextMessage: h.sendTextMessage,
  sendMediaMessage: h.sendMediaMessage,
  sendTemplateMessage: h.sendTemplateMessage,
  sendInteractiveButtons: h.sendInteractiveButtons,
  sendInteractiveList: h.sendInteractiveList,
  sendReactionMessage: h.sendReactionMessage,
  sendTypingIndicator: h.sendTypingIndicator,
}))
vi.mock('./encryption', () => ({
  decrypt: h.decrypt,
}))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      h.state.adminQueries.push(table)
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({
              data: h.state.config,
              error: null,
            }),
          }),
        }),
      }
    },
  }),
}))

import {
  getTransport,
  normalizeProvider,
  TransportUnavailableError,
  WhatsAppNotConfiguredError,
} from './transport'
import { createMetaTransport } from './transport-meta'

const CONFIG = {
  provider: 'cloud_api',
  phone_number_id: 'pn-1',
  access_token: 'enc-token',
}

beforeEach(() => {
  vi.clearAllMocks()
  h.state.config = CONFIG
  h.state.adminQueries = []
})

describe('normalizeProvider', () => {
  it('keeps cloud_api as the default for missing or unknown values', () => {
    expect(normalizeProvider(undefined)).toBe('cloud_api')
    expect(normalizeProvider(null)).toBe('cloud_api')
    expect(normalizeProvider('cloud_api')).toBe('cloud_api')
    expect(normalizeProvider('something-else')).toBe('cloud_api')
  })

  it('recognises baileys', () => {
    expect(normalizeProvider('baileys')).toBe('baileys')
  })
})

describe('getTransport', () => {
  it('loads the account config and defaults a legacy row to cloud_api', async () => {
    h.state.config = { phone_number_id: 'pn-1', access_token: 'enc-token' }

    const transport = await getTransport('acc-1')

    expect(h.state.adminQueries).toEqual(['whatsapp_config'])
    expect(transport.provider).toBe('cloud_api')
    const result = await transport.sendText({ to: '15551230000', text: 'hi' })
    expect(result).toEqual({ providerMessageId: 'wamid.text' })
    expect(h.decrypt).toHaveBeenCalledWith('enc-token')
    expect(h.sendTextMessage).toHaveBeenCalledWith({
      phoneNumberId: 'pn-1',
      accessToken: 'decrypted:enc-token',
      to: '15551230000',
      text: 'hi',
      contextMessageId: undefined,
    })
  })

  it('uses a passed config row without querying the database again', async () => {
    const transport = await getTransport('acc-1', { config: CONFIG })

    expect(h.state.adminQueries).toEqual([])
    expect(transport.provider).toBe('cloud_api')
    expect(h.decrypt).toHaveBeenCalledWith('enc-token')
  })

  it('uses passed credentials as-is, without querying or decrypting', async () => {
    const transport = await getTransport('acc-1', {
      credentials: {
        provider: 'cloud_api',
        phoneNumberId: 'pn-2',
        accessToken: 'plain-token',
      },
    })

    expect(h.state.adminQueries).toEqual([])
    expect(h.decrypt).not.toHaveBeenCalled()
    await transport.sendTyping({ messageId: 'wamid.in' })
    expect(h.sendTypingIndicator).toHaveBeenCalledWith({
      phoneNumberId: 'pn-2',
      accessToken: 'plain-token',
      messageId: 'wamid.in',
    })
  })

  it('loads the config through a caller-supplied db client', async () => {
    const from = vi.fn((table: string) => {
      expect(table).toBe('whatsapp_config')
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({ data: CONFIG, error: null }),
          }),
        }),
      }
    })
    const transport = await getTransport('acc-1', {
      db: { from } as unknown as SupabaseClient,
    })

    expect(from).toHaveBeenCalledTimes(1)
    expect(h.state.adminQueries).toEqual([])
    expect(transport.provider).toBe('cloud_api')
  })

  it('rejects a baileys account with a typed unavailable error', async () => {
    await expect(
      getTransport('acc-1', {
        config: { provider: 'baileys', phone_number_id: null, access_token: null },
      })
    ).rejects.toBeInstanceOf(TransportUnavailableError)
    await expect(
      getTransport('acc-1', {
        credentials: {
          provider: 'baileys',
          phoneNumberId: '',
          accessToken: '',
        },
      })
    ).rejects.toMatchObject({ provider: 'baileys' })
    expect(h.sendTextMessage).not.toHaveBeenCalled()
  })

  it('throws WhatsAppNotConfiguredError when the account has no config row', async () => {
    h.state.config = null
    await expect(getTransport('acc-1')).rejects.toBeInstanceOf(
      WhatsAppNotConfiguredError
    )
  })

  it('throws WhatsAppNotConfiguredError when a cloud_api row lacks Meta credentials', async () => {
    await expect(
      getTransport('acc-1', {
        config: { provider: 'cloud_api', phone_number_id: null, access_token: null },
      })
    ).rejects.toBeInstanceOf(WhatsAppNotConfiguredError)
    await expect(
      getTransport('acc-1', {
        config: { provider: 'cloud_api', phone_number_id: 'pn-1', access_token: null },
      })
    ).rejects.toBeInstanceOf(WhatsAppNotConfiguredError)
  })
})

describe('createMetaTransport (transport-meta)', () => {
  const transport = createMetaTransport({
    phoneNumberId: 'pn-1',
    accessToken: 'token-1',
  })

  it('exposes the cloud_api provider', () => {
    expect(transport.provider).toBe('cloud_api')
  })

  it('sendText maps to sendTextMessage and returns providerMessageId', async () => {
    const result = await transport.sendText({
      to: '15551230000',
      text: 'hello',
      contextMessageId: 'wamid.parent',
    })
    expect(h.sendTextMessage).toHaveBeenCalledWith({
      phoneNumberId: 'pn-1',
      accessToken: 'token-1',
      to: '15551230000',
      text: 'hello',
      contextMessageId: 'wamid.parent',
    })
    expect(result).toEqual({ providerMessageId: 'wamid.text' })
  })

  it('sendMedia maps to sendMediaMessage', async () => {
    const result = await transport.sendMedia({
      to: '15551230000',
      accountId: 'acc-1',
      kind: 'image',
      link: 'https://cdn.example.com/a.png',
      caption: 'look',
      filename: 'a.png',
      contextMessageId: 'wamid.parent',
    })
    expect(h.sendMediaMessage).toHaveBeenCalledWith({
      phoneNumberId: 'pn-1',
      accessToken: 'token-1',
      to: '15551230000',
      accountId: 'acc-1',
      kind: 'image',
      link: 'https://cdn.example.com/a.png',
      caption: 'look',
      filename: 'a.png',
      contextMessageId: 'wamid.parent',
    })
    expect(result).toEqual({ providerMessageId: 'wamid.media' })
  })

  it('sendTemplate maps to sendTemplateMessage', async () => {
    const template = {
      id: 'tpl-1',
      user_id: 'u-1',
      name: 'order_update',
      category: 'Utility' as const,
      body_text: 'Hi {{1}}',
      created_at: '2026-01-01T00:00:00Z',
    }
    const result = await transport.sendTemplate({
      to: '15551230000',
      accountId: 'acc-1',
      templateName: 'order_update',
      language: 'en_US',
      template,
      messageParams: { body: ['Ada'] },
      params: ['Ada'],
      contextMessageId: 'wamid.parent',
    })
    expect(h.sendTemplateMessage).toHaveBeenCalledWith({
      phoneNumberId: 'pn-1',
      accessToken: 'token-1',
      to: '15551230000',
      accountId: 'acc-1',
      templateName: 'order_update',
      language: 'en_US',
      template,
      messageParams: { body: ['Ada'] },
      params: ['Ada'],
      contextMessageId: 'wamid.parent',
    })
    expect(result).toEqual({ providerMessageId: 'wamid.tpl' })
  })

  it('sendInteractiveButtons maps to sendInteractiveButtons', async () => {
    const result = await transport.sendInteractiveButtons({
      to: '15551230000',
      bodyText: 'Pick one',
      headerText: 'Header',
      footerText: 'Footer',
      buttons: [{ id: 'a', title: 'A' }],
      contextMessageId: 'wamid.parent',
    })
    expect(h.sendInteractiveButtons).toHaveBeenCalledWith({
      phoneNumberId: 'pn-1',
      accessToken: 'token-1',
      to: '15551230000',
      bodyText: 'Pick one',
      headerText: 'Header',
      footerText: 'Footer',
      buttons: [{ id: 'a', title: 'A' }],
      contextMessageId: 'wamid.parent',
    })
    expect(result).toEqual({ providerMessageId: 'wamid.btn' })
  })

  it('sendInteractiveList maps to sendInteractiveList', async () => {
    const sections = [
      { title: 'Section', rows: [{ id: 'r1', title: 'Row 1' }] },
    ]
    const result = await transport.sendInteractiveList({
      to: '15551230000',
      bodyText: 'Choose',
      buttonLabel: 'Open',
      headerText: 'Header',
      footerText: 'Footer',
      sections,
      contextMessageId: 'wamid.parent',
    })
    expect(h.sendInteractiveList).toHaveBeenCalledWith({
      phoneNumberId: 'pn-1',
      accessToken: 'token-1',
      to: '15551230000',
      bodyText: 'Choose',
      buttonLabel: 'Open',
      headerText: 'Header',
      footerText: 'Footer',
      sections,
      contextMessageId: 'wamid.parent',
    })
    expect(result).toEqual({ providerMessageId: 'wamid.list' })
  })

  it('sendReaction maps to sendReactionMessage', async () => {
    const result = await transport.sendReaction({
      to: '15551230000',
      targetMessageId: 'wamid.target',
      emoji: '👍',
    })
    expect(h.sendReactionMessage).toHaveBeenCalledWith({
      phoneNumberId: 'pn-1',
      accessToken: 'token-1',
      to: '15551230000',
      targetMessageId: 'wamid.target',
      emoji: '👍',
    })
    expect(result).toEqual({ providerMessageId: 'wamid.react' })
  })

  it('sendTyping maps to sendTypingIndicator with the exact args shape', async () => {
    const result = await transport.sendTyping({ messageId: 'wamid.in' })
    expect(h.sendTypingIndicator).toHaveBeenCalledWith({
      phoneNumberId: 'pn-1',
      accessToken: 'token-1',
      messageId: 'wamid.in',
    })
    expect(result).toBeUndefined()
  })

  it('propagates provider errors unchanged', async () => {
    const failure = new Error('Meta API error: 400')
    h.sendTextMessage.mockRejectedValueOnce(failure)
    await expect(
      transport.sendText({ to: '15551230000', text: 'hello' })
    ).rejects.toBe(failure)
  })
})
