import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { unstable_doesMiddlewareMatch as matches } from 'next/experimental/testing/server'
import { recentErrors } from '@/lib/observability/errors'
import { config } from '@/proxy'
import { POST } from './route'

let lines: Array<Record<string, string>>
beforeEach(() => {
  lines = []
  vi.spyOn(console, 'error').mockImplementation((line: string) => void lines.push(JSON.parse(line)))
})
afterEach(() => vi.restoreAllMocks())

const send = (body: unknown, ip = '203.0.113.1') =>
  POST(new Request('http://localhost/api/health/client-error', {
    method: 'POST', headers: { 'x-forwarded-for': ip }, body: typeof body === 'string' ? body : JSON.stringify(body),
  }))

it('a broken screen is written down and raises an alert', async () => {
  const before = recentErrors().browser
  expect((await send({
    kind: 'screen', name: 'TypeError', message: "Cannot read properties of undefined (reading 'map')",
    path: '/inbox/0b9f6c1e-1111-4222-8333-444455556666', digest: '123456',
    stack: 'TypeError: x\n at r (https://crm.example.com/_next/static/chunks/ab12.js:1:2345)',
  })).status).toBe(204)
  expect(lines[0]).toMatchObject({
    event: 'browser.error', kind: 'screen', path: '/inbox/:id', digest: '123456', at: '/_next/static/chunks/ab12.js:1:2345',
  })
  expect(recentErrors().browser).toBe(before + 1)
})

it('keeps no words or numbers of a customer', async () => {
  await send({ kind: 'script', message: 'Unexpected token "Hola, soy Ana" at 51987654321', path: '/contacts?q=51987654321' })
  expect(JSON.stringify(lines)).not.toMatch(/Ana|51987654321/)
})

it('ignores what is not a report, what is too large and what comes too often', async () => {
  await send('not json', '203.0.113.2')
  await send({ message: 'x'.repeat(5_000) }, '203.0.113.2')
  expect(lines).toHaveLength(0)
  for (let i = 0; i < 30; i++) await send({ kind: 'script' }, '203.0.113.3')
  expect(lines).toHaveLength(20)
})

it('the health routes do not wait for the session lookup of the proxy', () => {
  const through = (url: string) => matches({ config, nextConfig: {}, url })
  for (const path of ['/api/health', '/api/health/live', '/api/health/operations', '/api/health/client-error']) {
    expect(through(path)).toBe(false)
  }
  for (const path of ['/api/health/notices', '/api/healthy', '/inbox', '/api/whatsapp/send']) expect(through(path)).toBe(true)
})
