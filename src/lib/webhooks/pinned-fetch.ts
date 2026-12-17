// ============================================================
// Outbound requests to a URL that someone typed into the app.
//
// `isDeliverableUrl` checks the host before the request. This applies the
// same rule at the moment of connecting: the socket resolves the name
// once, checks every address and opens only to those.
//
// It goes through `globalThis.fetch` so the doubles in src/test/db and
// e2e/support keep intercepting it. The agent is the one built into
// Node: it always matches that `fetch` and needs no dependency.
// ============================================================

import dns from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';

import { isPrivateOrReservedIp } from './ssrf';

// The DOM typings win over Node's here and leave `dispatcher` out.
type Dispatcher = object;
type AgentClass = new (options: { connect: { lookup: LookupFunction } }) => Dispatcher;

class BlockedDestinationError extends Error {
  constructor(host: string) {
    super(`Destination is not publicly reachable: ${host}`);
    this.name = 'BlockedDestinationError';
  }
}

/** `fetch` reports a connection failure as the `cause` of its own error. */
export function isBlockedDestination(err: unknown): boolean {
  return (
    err instanceof BlockedDestinationError ||
    (err instanceof Error && err.cause instanceof BlockedDestinationError)
  );
}

const validatedLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '');
    if (addresses.length === 0 || addresses.some((a) => isPrivateOrReservedIp(a.address))) {
      return callback(new BlockedDestinationError(hostname), '');
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

let agent: Dispatcher | null = null;

function validatedAgent(): Dispatcher {
  if (agent) return agent;
  void globalThis.Headers; // Node loads its HTTP client on first use of these globals.
  const current = (globalThis as Record<symbol, unknown>)[
    Symbol.for('undici.globalDispatcher.1')
  ] as { constructor: AgentClass } | undefined;
  // Without that class there is no way to check the connection, so nothing
  // is sent. pinned-fetch.test.ts fails first if a Node version changes it.
  if (current?.constructor.name !== 'Agent') {
    throw new Error('This Node version does not expose the HTTP agent pinnedFetch needs');
  }
  agent = new current.constructor({ connect: { lookup: validatedLookup } });
  return agent;
}

/** `fetch` that only connects to public addresses and never follows redirects. */
export async function pinnedFetch(
  url: string | URL,
  init: Omit<RequestInit, 'redirect' | 'dispatcher'> = {},
): Promise<Response> {
  // A literal address never reaches the lookup above.
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && isPrivateOrReservedIp(host)) throw new BlockedDestinationError(host);
  const pinned = { ...init, redirect: 'manual' as const, dispatcher: validatedAgent() };
  return fetch(url, pinned);
}
