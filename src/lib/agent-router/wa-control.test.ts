import { describe, it, expect, vi, beforeEach } from 'vitest'

type Row = Record<string, unknown>
const t: { agents: Row[]; cfg: Row | null } = { agents: [], cfg: null }

vi.mock('@supabase/supabase-js', () => {
  const make = (table: string) => {
    const q: Record<string, unknown> = {}
    const done = () =>
      table === 'agents' ? { data: t.agents, error: null }
      : table === 'whatsapp_config' ? { data: t.cfg, error: null }
      : { data: null, error: null }
    Object.assign(q, {
      select: () => q, eq: () => q, gte: () => q, gt: () => q, order: () => q, limit: () => q, insert: () => q, update: () => q,
      maybeSingle: () => Promise.resolve(done()),
      then: (res: (v: unknown) => unknown) => Promise.resolve(done()).then(res),
    })
    return q
  }
  return { createClient: () => ({ from: make }) }
})

import { routeMessage } from './router'

const input = { tenantId: 't', conversationId: 'c', contactPhone: '911', inboundText: 'hello', isAdLead: false }

describe('WhatsApp AI control', () => {
  beforeEach(() => { t.agents = []; t.cfg = null })

  it('master switch off → no agent answers', async () => {
    t.agents = [{ id: 'a1', agent_type: 'sales', created_at: '2026-01-01', whatsapp_enabled: true }]
    t.cfg = { ai_replies_enabled: false, whatsapp_agent_id: null, ads_agent_id: null }
    expect(await routeMessage(input)).toBeNull()
  })

  it('agent with whatsapp_enabled=false is ignored', async () => {
    t.agents = [{ id: 'a1', agent_type: 'sales', created_at: '2026-01-01', whatsapp_enabled: false }]
    t.cfg = { ai_replies_enabled: true, whatsapp_agent_id: null, ads_agent_id: null }
    expect(await routeMessage(input)).toBeNull()
  })

  it('explicitly chosen WhatsApp agent answers even if its toggle is off', async () => {
    t.agents = [{ id: 'a1', agent_type: 'sales', created_at: '2026-01-01', whatsapp_enabled: false }]
    t.cfg = { ai_replies_enabled: true, whatsapp_agent_id: 'a1', ads_agent_id: null }
    const r = await routeMessage(input)
    expect(r?.agentId).toBe('a1')
  })

  it('column missing (old DB) keeps old behaviour', async () => {
    t.agents = [{ id: 'a1', agent_type: 'sales', created_at: '2026-01-01' }]
    t.cfg = { whatsapp_agent_id: null, ads_agent_id: null }
    const r = await routeMessage(input)
    expect(r?.agentId).toBe('a1')
  })
})
