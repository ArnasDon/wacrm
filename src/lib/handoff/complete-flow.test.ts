import { beforeEach, describe, expect, it, vi } from 'vitest'
const h = vi.hoisted(() => ({ send: vi.fn(), generate: vi.fn(), process: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/flows/meta-send', () => ({ engineSendText: h.send }))
vi.mock('@/lib/ai/generate', () => ({ generateReply: h.generate }))
vi.mock('./notifications', () => ({ processHandoffJob: h.process }))
import { completeHandoff } from './complete'
import type { AiConfig } from '@/lib/ai/types'
const db = {
  rpc: h.rpc,
  from: () => {
    const chain = { select: () => chain, eq: () => chain,
      maybeSingle: async () => ({ data: { name: 'Amina', phone: '254000' } }) }
    return chain
  },
}
const args = { db, accountId: 'account', conversationId: 'chat', contactId: 'contact',
  configOwnerUserId: 'owner', messages: [{ role: 'user' as const, content: 'My order never arrived' }],
  config: {} as AiConfig, line: 'I’m sorry your order has not arrived. I’ll pass this to the team.' }
beforeEach(() => {
  h.rpc.mockImplementation(async (name: string) => ({ data: name === 'reserve_handoff_start' ? true : 'job', error: null }))
  h.generate.mockResolvedValue({ text: 'Order missing, customer is upset.', handoff: false })
  h.send.mockResolvedValue({})
  h.process.mockResolvedValue(undefined)
})
describe('complete handoff', () => {
  it('sends the line before flagging and broadcasting to the team', async () => {
    await completeHandoff(args as never)
    expect(h.send).toHaveBeenCalledWith(expect.objectContaining({ text: args.line, accountId: 'account' }))
    expect(h.rpc).toHaveBeenCalledWith('flag_ai_handoff', expect.objectContaining({
      p_sent: true, p_summary: 'Amina — Order missing, customer is upset.',
    }))
    expect(h.send.mock.invocationCallOrder[0]).toBeLessThan(h.rpc.mock.invocationCallOrder[1])
    expect(h.process).toHaveBeenCalledWith(args.db, 'job')
  })
  it('persists an unsent line for retry when WhatsApp fails', async () => {
    h.send.mockRejectedValueOnce(new Error('offline'))
    await completeHandoff(args as never)
    expect(h.rpc).toHaveBeenCalledWith('flag_ai_handoff', expect.objectContaining({ p_sent: false, p_reply: args.line }))
  })
  it('does nothing if another worker reserved the handoff', async () => {
    h.rpc.mockResolvedValueOnce({ data: false })
    await completeHandoff(args as never)
    expect(h.send).not.toHaveBeenCalled()
    expect(h.process).not.toHaveBeenCalled()
  })
  it('uses an accurate excerpt when summary generation fails', async () => {
    h.generate.mockRejectedValueOnce(new Error('offline'))
    await completeHandoff(args as never)
    expect(h.rpc).toHaveBeenCalledWith('flag_ai_handoff', expect.objectContaining({
      p_summary: 'Amina — My order never arrived',
    }))
  })
})

