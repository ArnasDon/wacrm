import { afterEach, describe, expect, it, vi } from 'vitest'
import { partialReply, readSse, replyDeltas, streamAnthropic, streamOpenAi } from './stream'

describe('partialReply', () => {
  it('is empty before the reply starts', () => {
    expect(partialReply('')).toBe('')
    expect(partialReply('{"rep')).toBe('')
    expect(partialReply('```json\n{"reply": ')).toBe('')
  })

  it('reads the reply written so far, also inside a code fence', () => {
    expect(partialReply('```json\n{"reply": "Olá, tudo')).toBe('Olá, tudo')
    expect(partialReply('{"reply":"Pronto.","actions":[{"kind":"note","text":"x"}]}')).toBe('Pronto.')
  })

  it('ignores a "reply" that is not the first key of the answer', () => {
    expect(partialReply('{"actions":[{"kind":"flow","options":[{"label":"A","reply":"Abrimos')).toBe('')
  })

  it('decodes escapes and waits for one cut in half', () => {
    expect(partialReply('{"reply":"linha 1\\nlinha 2 \\"ok\\"')).toBe('linha 1\nlinha 2 "ok"')
    expect(partialReply('{"reply":"a\\')).toBe('a')
    expect(partialReply('{"reply":"a\\u00e')).toBe('a')
    expect(partialReply('{"reply":"a\\u00e9b')).toBe('aéb')
    expect(partialReply('{"reply":"\\ud83d\\ude00!')).toBe('😀!')
    expect(partialReply('{"reply":"x\\ud83d')).toBe('x')
  })
})

describe('replyDeltas', () => {
  it('sends only the new part of the reply', () => {
    const pieces: string[] = []
    const feed = replyDeltas((p) => pieces.push(p))
    let raw = ''
    for (const chunk of ['{"re', 'ply": "Oi', ', Ana', '.", "actions": [{"kind":"note","text":"nada"}', ']}']) {
      raw += chunk
      feed(raw)
    }
    expect(pieces).toEqual(['Oi', ', Ana', '.'])
  })
})

function body(...chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  return new ReadableStream({
    start(c) {
      for (const chunk of chunks) c.enqueue(enc.encode(chunk))
      c.close()
    },
  })
}

describe('readSse', () => {
  const read = async (...chunks: string[]) => {
    const out: string[] = []
    await readSse(body(...chunks), (data) => out.push(data))
    return out
  }

  it('splits events when a CRLF is cut between two chunks', async () => {
    expect(await read('data: a\r', '\n\r', '\ndata: b\r\n\r\n')).toEqual(['a', 'b'])
  })

  it('accepts LF and lone CR line endings', async () => {
    expect(await read('data: a\n\ndata: b\n\n')).toEqual(['a', 'b'])
    expect(await read('data: a\r\rdata: b\r', '\r')).toEqual(['a', 'b'])
  })

  it('joins multi-line data, skips comments and keeps one leading space rule', async () => {
    expect(await read(': ping\n\ndata: x\ndata:  y\n\n')).toEqual(['x\n y'])
  })
})

const args = {
  apiKey: 'k',
  model: 'm',
  systemPrompt: 's',
  messages: [{ role: 'user' as const, content: 'oi' }],
  timeoutMs: 5000,
}
const sse = (events: unknown[], end = '') =>
  events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('') + end
const respond = (text: string) => vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body(text))))

describe('streamOpenAi', () => {
  afterEach(() => vi.unstubAllGlobals())
  const piece = (content: string, finish: string | null = null) => ({ choices: [{ delta: { content }, finish_reason: finish }] })

  it('succeeds only after [DONE]', async () => {
    respond(sse([piece('{"reply":"Oi"}', 'stop'), '[DONE]']))
    await expect(streamOpenAi(args, () => {})).resolves.toMatchObject({ text: '{"reply":"Oi"}' })
  })

  it('fails when the connection closes in the middle of the answer', async () => {
    respond(sse([piece('{"reply":"Começo da')]))
    await expect(streamOpenAi(args, () => {})).rejects.toMatchObject({ code: 'incomplete_response' })
  })

  it('fails when the answer was cut at the token limit', async () => {
    respond(sse([piece('{"reply":"long', 'length'), '[DONE]']))
    await expect(streamOpenAi(args, () => {})).rejects.toMatchObject({ code: 'truncated_response' })
  })
})

describe('streamAnthropic', () => {
  afterEach(() => vi.unstubAllGlobals())
  const text = (t: string) => ({ type: 'content_block_delta', delta: { type: 'text_delta', text: t } })

  it('succeeds only after message_stop', async () => {
    respond(sse([{ type: 'message_start', message: { usage: { input_tokens: 3 } } }, text('{"reply":"Oi"}'), { type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' }]))
    await expect(streamAnthropic(args, () => {})).resolves.toMatchObject({ text: '{"reply":"Oi"}' })
  })

  it('fails when the stream ends without message_stop', async () => {
    respond(sse([text('{"reply":"Começo')]))
    await expect(streamAnthropic(args, () => {})).rejects.toMatchObject({ code: 'incomplete_response' })
  })

  it('fails when the answer hit max_tokens', async () => {
    respond(sse([text('{"reply":"x'), { type: 'message_delta', delta: { stop_reason: 'max_tokens' } }, { type: 'message_stop' }]))
    await expect(streamAnthropic(args, () => {})).rejects.toMatchObject({ code: 'truncated_response' })
  })
})

