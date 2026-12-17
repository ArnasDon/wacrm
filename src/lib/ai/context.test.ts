import { afterEach, describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildConversationContext } from './context'
import { resolveAiAttachment } from './attachments'

vi.mock('./attachments', () => ({ resolveAiAttachment: vi.fn() }))
afterEach(() => vi.clearAllMocks())

/** Minimal fake matching the query chain in buildConversationContext:
 *  from().select().eq().eq().order().limit() → { data, error }. */
function fakeDb(rows: unknown[]): SupabaseClient {
  const chain = {
    from: () => chain,
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    order: () => chain,
    limit: () => Promise.resolve({ data: rows, error: null }),
  }
  return chain as unknown as SupabaseClient
}

describe('buildConversationContext', () => {
  it('omits disabled PDFs and keeps captionless customer images as binary parts', async () => {
    const image = { type: 'image' as const, mediaType: 'image/png' as const, base64: 'cG5n' }
    vi.mocked(resolveAiAttachment).mockResolvedValue(image)
    const db = fakeDb([
      { sender_type: 'customer', content_type: 'image', content_text: null, media_url: '/api/whatsapp/media/1001' },
      { sender_type: 'customer', content_type: 'document', content_text: 'readme.pdf', media_url: '/api/whatsapp/media/1000' },
      { sender_type: 'agent', content_type: 'text', content_text: 'A prior reply' },
    ])

    const out = await buildConversationContext(db, 'conv-1', 9, {
      accountId: 'acct', readImages: true, readPdfs: false,
    })

    expect(out).toEqual([{ role: 'assistant', content: 'A prior reply' }, { role: 'user', content: [image] }])
    expect(resolveAiAttachment).toHaveBeenCalledOnce()
    expect(resolveAiAttachment).toHaveBeenCalledWith(db, 'acct', expect.objectContaining({
      media_url: '/api/whatsapp/media/1001',
    }), expect.any(AbortSignal))
  })

  it('gives the model an unavailable attachment marker and preserves its caption', async () => {
    vi.mocked(resolveAiAttachment).mockResolvedValue(null)
    const out = await buildConversationContext(fakeDb([
      { sender_type: 'customer', content_type: 'document', content_text: 'Can you check this?', media_url: '/api/whatsapp/media/1000' },
    ]), 'conv-1', 9, { accountId: 'acct', readImages: false, readPdfs: true })

    expect(out).toEqual([{
      role: 'user',
      content: '[Document attachment was unavailable to read]\nCan you check this?',
    }])
  })

  it('maps sender_type to role and returns chronological order', async () => {
    // DB returns newest-first (created_at DESC); the fn reverses it.
    const rows = [
      { sender_type: 'customer', content_text: 'third' },
      { sender_type: 'agent', content_text: 'second' },
      { sender_type: 'customer', content_text: 'first' },
    ]
    const out = await buildConversationContext(fakeDb(rows), 'conv-1')
    expect(out).toEqual([
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'second' },
      { role: 'user', content: 'third' },
    ])
  })

  it('closes the conversation with the message being answered, whatever its time (BIZ-005)', async () => {
    const rows = [
      { sender_type: 'bot', content_text: 'reply', message_id: 'b1' },
      { sender_type: 'customer', content_text: 'question', message_id: 'c2' },
      { sender_type: 'customer', content_text: 'hello', message_id: 'c1' },
    ]
    const text = async (wamid?: string) =>
      (await buildConversationContext(fakeDb(rows.slice()), 'conv-1', 9, undefined, wamid)).map((message) => message.content)
    expect(await text('c2')).toEqual(['hello', 'reply', 'question'])
    expect(await text()).toEqual(['hello', 'question', 'reply'])
    // Pending customer messages keep their own order.
    rows.shift()
    expect(await text('c1')).toEqual(['hello', 'question'])
  })

  it('treats bot messages as assistant', async () => {
    const out = await buildConversationContext(
      fakeDb([{ sender_type: 'bot', content_text: 'auto reply' }]),
      'conv-1',
    )
    expect(out).toEqual([{ role: 'assistant', content: 'auto reply' }])
  })

  it('drops empty / whitespace-only messages', async () => {
    const out = await buildConversationContext(
      fakeDb([
        { sender_type: 'customer', content_text: '   ' },
        { sender_type: 'customer', content_text: null },
        { sender_type: 'customer', content_text: 'real' },
      ]),
      'conv-1',
    )
    expect(out).toEqual([{ role: 'user', content: 'real' }])
  })
})
