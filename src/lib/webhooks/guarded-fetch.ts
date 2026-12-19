import { lookup } from 'node:dns/promises'
import { isIP, type LookupFunction } from 'node:net'
import { Agent } from 'undici'
import { isPrivateOrReservedIp, type DeliverableUrlOptions } from './ssrf'

function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
}

function lookupError(): NodeJS.ErrnoException {
  return Object.assign(new Error('No permitted outbound address'), { code: 'EHOSTUNREACH' })
}

// This lookup supplies the socket with the same addresses it checks. Keep
// the original URL/hostname so TLS still authenticates the intended host.
export const lookupPublicAddress: LookupFunction = (hostname, options, callback) => {
  const host = normalizeHost(hostname)
  if (!host || host === 'localhost' || /\.(?:localhost|local|internal)$/.test(host)) {
    callback(lookupError(), [])
    return
  }
  void lookup(hostname, { all: true, hints: options.hints }).then(
    (addresses) => {
      const accepted = addresses.filter(({ family }) => !options.family || options.family === family)
      const first = accepted[0]
      if (!first || addresses.some(({ address }) => isPrivateOrReservedIp(address))) {
        callback(lookupError(), [])
      } else if (options.all) {
        callback(null, accepted)
      } else {
        callback(null, first.address, first.family)
      }
    },
    () => callback(lookupError(), []),
  )
}

const publicDispatcher = new Agent({ connect: { lookup: lookupPublicAddress } })

export function fetchGuardedUrl(
  rawUrl: string,
  init: RequestInit,
  options: DeliverableUrlOptions = {},
): Promise<Response> {
  const url = new URL(rawUrl)
  const host = normalizeHost(url.hostname)
  if (!host || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Invalid outbound URL')
  }
  const allowPrivate = [...(options.allowPrivateHosts ?? [])]
    .some((name) => normalizeHost(name) === host)
  // Node connects directly to address literals, without invoking lookup.
  if (!allowPrivate && isIP(host) && isPrivateOrReservedIp(host)) {
    throw lookupError()
  }
  const guardedInit: RequestInit & { dispatcher?: Agent } = {
    ...init,
    cache: 'no-store',
    redirect: 'manual',
    dispatcher: allowPrivate ? undefined : publicDispatcher,
  }
  return fetch(rawUrl, guardedInit)
}
