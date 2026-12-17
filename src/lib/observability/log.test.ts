import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { log, withLogContext } from './log'
import { wamidRef } from './redact'

const PHONE = '51987654321'
// A real id is base64 of a structure that holds the number in clear.
const WAMID = `wamid.${Buffer.from(`\x18\x0b${PHONE}\x15\x02\x00A1B2C3D4E5F60718`).toString('base64')}`

let lines: string[]
const parsed = () => lines.map((line) => JSON.parse(line))

beforeEach(() => {
  lines = []
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((line: string) => void lines.push(line))
  }
})
afterEach(() => vi.restoreAllMocks())

describe('log', () => {
  it('writes one JSON line with the event and its identifiers', () => {
    log.event('message.received', { accountId: 'a-1', conversationId: 'c-1', wamid: WAMID, code: 'text' })
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain('\n')
    expect(parsed()[0]).toMatchObject({
      level: 'info', event: 'message.received', account_id: 'a-1', conversation_id: 'c-1', code: 'text',
      wamid_ref: wamidRef(WAMID),
    })
  })

  it('follows one message through every stage with the same reference', async () => {
    await withLogContext({ accountId: 'a-1', wamid: WAMID }, async () => {
      log.event('message.received')
      await Promise.resolve()
      await withLogContext({ conversationId: 'c-1' }, async () => log.event('ai.replied'))
    })
    log.event('message.delivered', { wamid: WAMID })
    log.event('message.delivered', { wamid: 'wamid.other' })
    const trail = parsed().filter((line) => line.wamid_ref === wamidRef(WAMID))
    expect(trail.map((line) => line.event)).toEqual(['message.received', 'ai.replied', 'message.delivered'])
    expect(trail[1]).toMatchObject({ account_id: 'a-1', conversation_id: 'c-1' })
  })

  it('never writes a number, a message id or a row', () => {
    log.error('message.failed', {
      wamid: WAMID,
      note: `reply to +51 987 654 321 about ${WAMID}`,
      row: { phone: PHONE, content_text: 'private words' },
      error: Object.assign(new Error(`duplicate ${WAMID} for ${PHONE}`), {
        code: '23505', details: `Failing row contains (${PHONE}, private words)`,
      }),
    })
    for (const secret of [PHONE, '987 654', WAMID, WAMID.slice(6), 'private words']) {
      expect(lines[0]).not.toContain(secret)
    }
    expect(parsed()[0].error).toMatchObject({ code: '23505' })
  })

  it('keeps ids and dates readable', () => {
    const accountId = '12345678-1234-1234-1234-123456789012'
    log.event('cron.finished', { accountId, at: '2026-12-16T10:00:00.000Z', duration_ms: 12345678901 })
    expect(parsed()[0]).toMatchObject({ account_id: accountId, at: '2026-12-16T10:00:00.000Z' })
  })
})
