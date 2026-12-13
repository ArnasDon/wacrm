import { describe, it, expect, vi } from 'vitest'

let rows: Record<string, unknown>[] = []
vi.mock('@supabase/supabase-js', () => {
  const b: Record<string, unknown> = {}
  const chain = () => b
  Object.assign(b, {
    select: chain, eq: chain, or: chain, in: chain,
    limit: () => Promise.resolve({ data: rows, error: null }),
  })
  return { createClient: () => ({ from: () => b }) }
})

import { filterBroadcastPhones } from './manager'
import { syncConsentTag } from './consent-tags'

describe('duplicate contact rows', () => {
  it('opted_in is not hidden by a duplicate row with unknown status', async () => {
    rows = [
      { phone: '+919580101773', opt_in_status: 'opted_in' },
      { phone: '919580101773', opt_in_status: 'unknown' },
    ]
    const r = await filterBroadcastPhones('u', ['919580101773'], 'require_opted_in')
    expect(r.allowed).toEqual(['919580101773'])
  })
  it('opted_out still wins over opted_in', async () => {
    rows = [
      { phone: '+919580101773', opt_in_status: 'opted_in' },
      { phone: '919580101773', opt_in_status: 'opted_out' },
    ]
    const r = await filterBroadcastPhones('u', ['919580101773'], 'require_opted_in')
    expect(r.allowed).toEqual([])
  })
})

describe('syncConsentTag', () => {
  it('creates the tag, removes the opposite, attaches to contacts', async () => {
    const calls: string[] = []
    const mk = (t: string) => {
      const q: Record<string, unknown> = {}
      Object.assign(q, {
        select: () => q, eq: () => q, in: () => q,
        maybeSingle: () => Promise.resolve({ data: t === 'tags' && calls.includes('ins') ? { id: 'x' } : null }),
        insert: () => { calls.push('ins'); return { select: () => ({ single: () => Promise.resolve({ data: { id: 'new' } }) }) } },
        delete: () => { calls.push(`del:${t}`); return q },
        upsert: () => { calls.push(`up:${t}`); return Promise.resolve({}) },
      })
      return q
    }
    await syncConsentTag({ from: mk }, 'u', ['c1'], 'opted_in')
    expect(calls).toContain('ins')
    expect(calls).toContain('up:contact_tags')
  })
})
