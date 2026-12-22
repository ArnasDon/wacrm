import dns from 'node:dns'
import { createServer, type Server } from 'node:http'
import { gzipSync } from 'node:zlib'
import type { AddressInfo } from 'node:net'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const rebinding = vi.hoisted(() => {
  const state = {
    host: 'rebind.attacker.test',
    publicAddress: '93.184.216.34',
    lookups: 0,
    next(): string {
      state.lookups += 1
      return state.lookups === 1 ? state.publicAddress : '127.0.0.1'
    },
  }
  return state
})

const REBIND_HOST = rebinding.host
const PUBLIC_ADDRESS = rebinding.publicAddress

vi.mock('node:dns/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:dns/promises')>()
  const lookup = async (host: string, options?: unknown) => {
    if (host === rebinding.host) return [{ address: rebinding.next(), family: 4 }]
    return (actual.lookup as (h: string, o?: unknown) => Promise<unknown>)(host, options)
  }
  return { ...actual, default: { ...actual, lookup }, lookup }
})

vi.mock('@/lib/whatsapp/meta-api', () => ({
  uploadResumableMedia: vi.fn(async () => ({ handle: 'HANDLE123' })),
}))

import { isBlockedDestinationError, pinnedFetch, ResponseTooLargeError } from './pinned-fetch'
import { dispatchWebhookEvent } from './deliver'
import { encrypt } from '@/lib/whatsapp/encryption'
import { generateOpenAiCompatible } from '@/lib/ai/providers/openai-compatible'
import { ensureMediaHeaderHandle } from '@/lib/whatsapp/template-header-handle'

type LookupCallback = (err: NodeJS.ErrnoException | null, address: unknown, family?: number) => void

let server: Server
let port = 0
let connections = 0
let lookupAnswers: (host: string) => string[] | null = () => null
const realLookup = dns.lookup

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/compressed') {
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' })
      res.end(gzipSync(Buffer.alloc(20 * 1024 * 1024, 32)))
      return
    }
    if (req.url === '/nothing') {
      res.writeHead(204)
      res.end()
      return
    }
    res.writeHead(200, { 'content-type': 'image/png' })
    res.end(Buffer.alloc(64, 1))
  })
  server.on('connection', () => {
    connections += 1
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

beforeEach(() => {
  connections = 0
  rebinding.lookups = 0
  lookupAnswers = (host) => (host === REBIND_HOST ? [rebinding.next()] : null)
  vi.spyOn(dns, 'lookup').mockImplementation(((
    host: string,
    options: dns.LookupOptions | LookupCallback,
    callback?: LookupCallback,
  ) => {
    const cb = (typeof options === 'function' ? options : callback) as LookupCallback
    const opts = typeof options === 'function' ? {} : options
    const answers = lookupAnswers(host)
    if (!answers) return (realLookup as (...a: unknown[]) => void)(host, opts, cb)
    const addresses = answers.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
    process.nextTick(() => {
      if (opts.all) cb(null, addresses)
      else cb(null, addresses[0].address, addresses[0].family)
    })
  }) as unknown as typeof dns.lookup)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('pinnedFetch', () => {
  it('refuses to connect when the connect-time lookup returns a private address', async () => {
    lookupAnswers = (host) => (host === REBIND_HOST ? ['127.0.0.1'] : null)
    const err = await pinnedFetch(`http://${REBIND_HOST}:${port}/`, { redirect: 'manual' }).catch(
      (e: unknown) => e,
    )
    expect(isBlockedDestinationError(err)).toBe(true)
    expect(connections).toBe(0)
  })

  it('refuses a host when any one of its addresses is private', async () => {
    lookupAnswers = (host) => (host === REBIND_HOST ? [PUBLIC_ADDRESS, '127.0.0.1'] : null)
    const err = await pinnedFetch(`http://${REBIND_HOST}:${port}/`, { redirect: 'manual' }).catch(
      (e: unknown) => e,
    )
    expect(isBlockedDestinationError(err)).toBe(true)
    expect(connections).toBe(0)
  })

  it('refuses a private IP-literal URL', async () => {
    for (const url of [`http://127.0.0.1:${port}/`, `http://[::ffff:127.0.0.1]:${port}/`]) {
      const err = await pinnedFetch(url, { redirect: 'manual' }).catch((e: unknown) => e)
      expect(isBlockedDestinationError(err)).toBe(true)
    }
    expect(connections).toBe(0)
  })

  it('connects to an allow-listed private IP literal', async () => {
    const res = await pinnedFetch(
      `http://127.0.0.1:${port}/`,
      { redirect: 'manual' },
      { allowPrivateHosts: ['127.0.0.1'] },
    )
    expect(res.status).toBe(200)
    expect(connections).toBe(1)
  })

  it('connects to an allow-listed hostname that resolves privately', async () => {
    lookupAnswers = (host) => (host === 'ollama.lan' ? ['127.0.0.1'] : null)
    const res = await pinnedFetch(
      `http://ollama.lan:${port}/`,
      { redirect: 'manual' },
      { allowPrivateHosts: ['ollama.lan'] },
    )
    expect(res.status).toBe(200)
    expect(connections).toBe(1)
  })
})

describe('DNS rebinding after the up-front check (GHSA-4439-gv39-j8j4)', () => {
  it('openai-compatible provider never connects to the rebound private address', async () => {
    const err = await generateOpenAiCompatible({
      apiKey: 'k',
      model: 'm',
      systemPrompt: 's',
      messages: [{ role: 'user', content: 'hi' }],
      timeoutMs: 2_000,
      baseUrl: `https://${REBIND_HOST}:${port}/v1`,
    } as Parameters<typeof generateOpenAiCompatible>[0]).catch((e: unknown) => e)

    expect(rebinding.lookups).toBeGreaterThanOrEqual(1)
    expect(connections).toBe(0)
    expect((err as { code?: string }).code).toBe('blocked_url')
  })

  it('webhook delivery never connects to the rebound private address', async () => {
    const rpcs: string[] = []
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: () => builder,
      update: () => builder,
      contains: () =>
        Promise.resolve({
          data: [{ id: 'ep1', url: `http://${REBIND_HOST}:${port}/hook`, secret: encrypt('s') }],
          error: null,
        }),
      then: (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null }),
    }
    const db = {
      from: () => builder,
      rpc: (name: string) => {
        rpcs.push(name)
        return Promise.resolve({ data: null, error: null })
      },
    } as unknown as SupabaseClient
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    await dispatchWebhookEvent(db, 'acct', 'message.received', { x: 1 })

    expect(rebinding.lookups).toBeGreaterThanOrEqual(1)
    expect(connections).toBe(0)
    expect(rpcs).toEqual(['record_webhook_failure'])
  })

  it('template media header fetch never connects to the rebound private address', async () => {
    vi.stubEnv('META_APP_ID', 'app')
    const payload = {
      name: 't',
      category: 'Utility',
      language: 'en_US',
      body_text: 'hi',
      header_type: 'image',
      header_media_url: `http://${REBIND_HOST}:${port}/img.png`,
    } as Parameters<typeof ensureMediaHeaderHandle>[0]

    await expect(ensureMediaHeaderHandle(payload, 'tok', 'acct-1')).rejects.toThrow()

    expect(rebinding.lookups).toBeGreaterThanOrEqual(1)
    expect(connections).toBe(0)
    expect(payload.header_handle).toBeUndefined()
  })
})

describe('the size of a response', () => {
  const local = { allowPrivateHosts: new Set(['127.0.0.1']) }
  const get = (path: string, maxResponseBytes?: number) =>
    pinnedFetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' }, { ...local, maxResponseBytes })

  it('stops a small compressed reply that unpacks to far more than the limit', async () => {
    const res = await get('/compressed')
    expect(res.status).toBe(200)
    await expect(res.arrayBuffer()).rejects.toBeInstanceOf(ResponseTooLargeError)
  })

  it('reads a reply up to the limit and keeps its headers', async () => {
    const res = await get('/', 64)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect((await res.arrayBuffer()).byteLength).toBe(64)
    await expect((await get('/', 63)).arrayBuffer()).rejects.toBeInstanceOf(ResponseTooLargeError)
  })

  it('passes on a reply without a body', async () => {
    expect((await get('/nothing')).status).toBe(204)
  })
})
