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

export function isBlockedDestinationError(err: unknown): boolean {
  let current: unknown = err
  for (let depth = 0; current instanceof Error && depth < 5; depth++) {
    if ((current as { code?: unknown }).code === BLOCKED_DESTINATION_CODE) return true
    current = current.cause
  }
  return false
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

export async function pinnedFetch(
  url: string,
  init: PinnedFetchInit,
  options: DeliverableUrlOptions = {},
): Promise<Response> {
  const res = await undiciFetch(url, { ...init, dispatcher: agentFor(options) })
  return res as unknown as Response
}
