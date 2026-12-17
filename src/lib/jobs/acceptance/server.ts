import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { POST } from '@/app/api/whatsapp/webhook/route'
import { drainJobs } from '@/lib/jobs'
import { runPending } from './next-server'

// Meta is a double in the test that started this process.
const realFetch = globalThis.fetch
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input)
  if (url.startsWith(process.env.NEXT_PUBLIC_SUPABASE_URL!)) return realFetch(input, init)
  if (new URL(url).hostname === 'graph.facebook.com') return realFetch(process.env.META_DOUBLE_URL!, init)
  throw new Error(`Blocked: ${new URL(url).hostname}`)
}) as typeof fetch

export async function serve(): Promise<number> {
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    if (request.url === '/drain') {
      response.end(JSON.stringify(await drainJobs()))
      return
    }
    const result = await POST(
      new Request('http://localhost/webhook', {
        method: 'POST',
        headers: { 'x-hub-signature-256': String(request.headers['x-hub-signature-256']) },
        body: Buffer.concat(chunks),
      }),
    )
    response.writeHead(result.status).end(await result.text(), runPending)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}
