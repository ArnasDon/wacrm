import type { LookupAddress } from 'node:dns'
import { lookup } from 'node:dns/promises'
import { describe, expect, it, vi } from 'vitest'
import { fetchGuardedUrl, lookupPublicAddress } from './guarded-fetch'

vi.mock('node:dns/promises', () => ({ lookup: vi.fn() }))
const lookupAll = vi.mocked(lookup as (host: string, options: { all: true }) => Promise<LookupAddress[]>)

describe('outbound socket address checks', () => {
  it('returns the exact validated addresses to the socket', async () => {
    const addresses = [{ address: '1.1.1.1', family: 4 }, { address: '2606:4700:4700::1111', family: 6 }]
    lookupAll.mockResolvedValue(addresses)
    const result = await new Promise((resolve) => {
      lookupPublicAddress('example.test', { all: true }, (error, resolved) => resolve({ error, resolved }))
    })
    expect(result).toEqual({ error: null, resolved: addresses })
  })

  it('fails closed for reserved addresses returned to the socket', async () => {
    lookupAll.mockResolvedValue([{ address: '127.0.0.1', family: 4 }])
    const result = await new Promise((resolve) => {
      lookupPublicAddress('example.test', {}, (error, resolved) => resolve({ error, resolved }))
    })
    expect(result).toMatchObject({ error: { code: 'EHOSTUNREACH' }, resolved: [] })
  })

  it('sets the socket guard and disables redirect-following and caching', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response())
    try {
      await fetchGuardedUrl('https://example.test/path', { redirect: 'follow' })
      expect(fetchSpy).toHaveBeenCalledWith('https://example.test/path', expect.objectContaining({
        cache: 'no-store',
        redirect: 'manual',
        dispatcher: expect.any(Object),
      }))
    } finally {
      fetchSpy.mockRestore()
    }
  })
})
