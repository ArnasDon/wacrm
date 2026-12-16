import dns from 'node:dns'
import { isIP, type LookupFunction } from 'node:net'
import { Agent, buildConnector, fetch as undiciFetch } from 'undici'
import { isPrivateOrReservedIp, normalizedHostSet, type DeliverableUrlOptions } from './ssrf'

export const BLOCKED_DESTINATION_CODE = 'ERR_BLOCKED_DESTINATION'

export class BlockedDestinationError extends Error {
  readonly code = BLOCKED_DESTINATION_CODE

  constructor(host: string) {
    super(`Refusing to connect to non-public destination ${host}`)
    this.name = 'BlockedDestinationError'
  }
}

export class ResponseTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`Response is larger than ${maxBytes} bytes`)
    this.name = 'ResponseTooLargeError'
  }
}

export const DEFAULT_RESPONSE_MAX_BYTES = 1024 * 1024

export function isBlockedDestinationError(err: unknown): boolean {
  let current: unknown = err
  for (let depth = 0; current instanceof Error && depth < 5; depth++) {
    if ((current as { code?: unknown }).code === BLOCKED_DESTINATION_CODE) return true
    current = current.cause
  }
  return false
}

export interface PinnedFetchOptions extends DeliverableUrlOptions {
  maxResponseBytes?: number
}

export interface PinnedFetchInit {
  method?: string
  headers?: Record<string, string>
  body?: string
  redirect: 'manual'
  signal?: AbortSignal
}

function bareHost(host: string): string {
  return host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
}

function pinnedLookup(allowed: Set<string>): LookupFunction {
  return (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) {
        callback(err, '')
        return
      }
      const isAllowed = allowed.has(bareHost(hostname))
      if (
        !isAllowed &&
        (addresses.length === 0 || addresses.some((a) => isPrivateOrReservedIp(a.address)))
      ) {
        callback(new BlockedDestinationError(hostname), '')
        return
      }
      if (options.all) {
        callback(null, addresses)
        return
      }
      callback(null, addresses[0].address, addresses[0].family)
    })
  }
}

function createPinnedAgent(allowed: Set<string>): Agent {
  const connector = buildConnector({ lookup: pinnedLookup(allowed) })
  return new Agent({
    connect: (options, callback) => {
      const host = bareHost(options.hostname)
      if (isIP(host) && !allowed.has(host) && isPrivateOrReservedIp(host)) {
        callback(new BlockedDestinationError(host), null)
        return
      }
      connector(options, callback)
    },
  })
}

const agents = new Map<string, Agent>()

function agentFor(options: DeliverableUrlOptions): Agent {
  const allowed = normalizedHostSet(options.allowPrivateHosts)
  const key = [...allowed].sort().join(',')
  let agent = agents.get(key)
  if (!agent) {
    agent = createPinnedAgent(allowed)
    agents.set(key, agent)
  }
  return agent
}

function capResponseBytes(res: Response, maxBytes: number): Response {
  if (!res.body) return res
  let receivedBytes = 0
  const capped = res.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        receivedBytes += chunk.byteLength
        if (receivedBytes > maxBytes) {
          controller.error(new ResponseTooLargeError(maxBytes))
          return
        }
        controller.enqueue(chunk)
      },
    }),
  )
  return new Response(capped, {
    status: res.status,
    statusText: res.statusText,
    headers: [...res.headers],
  })
}

export async function pinnedFetch(
  url: string,
  init: PinnedFetchInit,
  options: PinnedFetchOptions = {},
): Promise<Response> {
  const res = (await undiciFetch(url, {
    ...init,
    dispatcher: agentFor(options),
  })) as unknown as Response
  return capResponseBytes(res, options.maxResponseBytes ?? DEFAULT_RESPONSE_MAX_BYTES)
}
